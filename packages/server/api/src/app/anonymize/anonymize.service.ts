import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PiiService } from '../pii/pii.service';
import { AppsService } from '../apps/apps.service';
import {
  SessionAccess,
  SessionsRepository,
} from '../sessions/sessions.repository';
import { AnonymizeDto, DeanonymizeDto, DetectDto } from './anonymize.dto';
import { AnonymizeOptions, Recognizer } from '@pii-shield/core';
import { TelemetryService } from '../telemetry/telemetry.service';
import { NerCoordinator } from '../pii/recognizers/ner-coordinator';
import { AppResponse } from '../apps/apps.dto';
import { BillingService, QuotaHold } from '../billing/billing.service';
import { RecognizerRegistryService } from '../recognizers/recognizer-registry.service';
import { NerModelService } from '../pii/ner-model.service';
import { PolicyService } from '../policy/policy.service';
import { EffectivePolicy } from '../policy/policy-engine';
import {
  assertDetectionCoverage,
  requestedNerBackends,
  assertPolicyActions,
  buildPrivacyOptions,
  recognizersForPolicy,
} from '../policy/privacy-pipeline';

export {
  narrowAllowList,
  narrowTypeAllowList,
} from '../policy/privacy-pipeline';

/**
 * Only restore tokens that were actually issued in this session's anonymized
 * output. A caller-injected placeholder that was never generated has no
 * business being expanded into PII.
 */
export function mappingsIssuedIn(
  anonymizedText: string,
  mapping: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!mapping) return undefined;
  return Object.fromEntries(
    Object.entries(mapping).filter(([token]) => anonymizedText.includes(token)),
  );
}

@Injectable()
export class AnonymizeService {
  constructor(
    private readonly pii: PiiService,
    private readonly apps: AppsService,
    private readonly sessions: SessionsRepository,
    private readonly telemetry: TelemetryService,
    private readonly ner: NerCoordinator,
    private readonly billing: BillingService,
    private readonly registry: RecognizerRegistryService,
    private readonly nerModels: NerModelService,
    private readonly policies: PolicyService,
  ) {}

  async anonymize(
    dto: AnonymizeDto,
    appIdHeader?: string,
    ownerId = 'anonymous',
  ) {
    const appId = appIdHeader ?? '';
    const span = this.telemetry.startSpan('pii_shield.anonymize', {
      'pii.language': dto.language ?? 'en',
      'app.id': appId,
    });
    const started = performance.now();
    let hold: QuotaHold | undefined;

    try {
      hold = this.billing.reserve({
        appId,
        endpoint: '/anonymize_unique',
        text: dto.text,
      });
      const app = this.resolveApp(appIdHeader);
      const policy = this.policies.effectiveForRequest({ appId });
      const options = this.optionsFor(dto, app, policy);
      options.placeholderNamespace = randomBytes(8).toString('hex');
      options.recognizers = this.recognizersFor(policy);
      const nerStarted = performance.now();
      const { requested, enabled } = requestedNerBackends(
        app,
        this.ner.backends,
      );
      const ner = enabled
        ? await this.ner.analyzeDetailed(
            dto.text,
            requested,
            this.nerModels.current,
          )
        : { results: [], failures: [] };
      this.telemetry.recordDetector(
        'async_ner',
        performance.now() - nerStarted,
      );
      if (ner.failures.length) {
        this.telemetry.recordDegradedRequest('/anonymize_unique');
      }
      this.assertCoverage(policy, app, ner.failures.length);
      const extraEntities = ner.results;
      if (extraEntities.length) options.additionalResults = extraEntities;
      span.setAttribute('pii.async_ner_entities', extraEntities.length);

      const engineStarted = performance.now();
      const result = this.pii.anonymize(dto.text, options);
      this.telemetry.recordDetector(
        'regex_engine',
        performance.now() - engineStarted,
      );
      this.assertNotBlocked(policy, result.entities);

      const session = this.sessions.save({
        appId,
        ownerId,
        anonymizedText: result.anonymizedText,
        entityMapping: result.entityMapping,
        hashMapping: result.hashMapping,
        encryptMapping: result.encryptMapping,
        ttlSeconds: retentionCap(
          policy.maxRetentionSeconds,
          app?.settings.retentionSeconds,
        ),
      });

      span.setAttribute('pii.entities_found', result.entities.length);
      span.setAttribute(
        'pii.placeholders_created',
        Object.keys(result.entityMapping).length,
      );
      this.telemetry.recordAnonymize(
        result.entities,
        appId,
        performance.now() - started,
      );
      this.billing.settle(hold, {
        appId,
        endpoint: '/anonymize_unique',
        text: dto.text,
        outputText: result.anonymizedText,
      });

      return {
        id: session.id,
        text: dto.text,
        anonymizedText: result.anonymizedText,
        entityMapping: result.entityMapping,
        hashMapping: result.hashMapping,
        encryptMapping: result.encryptMapping,
        entities: result.entities,
      };
    } catch (cause) {
      this.billing.release(hold);
      this.telemetry.recordError('/anonymize_unique', cause, appId);
      this.telemetry.recordSpanException(span, cause);
      throw cause;
    } finally {
      span.end();
    }
  }

  async detect(dto: DetectDto, appIdHeader?: string) {
    let hold: QuotaHold | undefined;
    try {
      hold = this.billing.reserve({
        appId: appIdHeader ?? '',
        endpoint: '/detect',
        text: dto.text,
      });
      const app = this.resolveApp(appIdHeader);
      const policy = this.policies.effectiveForRequest({
        appId: appIdHeader,
      });
      const options = this.optionsFor(dto, app, policy);
      options.recognizers = this.recognizersFor(policy);
      const nerStarted = performance.now();
      const { requested, enabled } = requestedNerBackends(
        app,
        this.ner.backends,
      );
      const ner = enabled
        ? await this.ner.analyzeDetailed(
            dto.text,
            requested,
            this.nerModels.current,
          )
        : { results: [], failures: [] };
      this.telemetry.recordDetector(
        'async_ner',
        performance.now() - nerStarted,
      );
      if (ner.failures.length) this.telemetry.recordDegradedRequest('/detect');
      this.assertCoverage(policy, app, ner.failures.length);
      if (ner.results.length) options.additionalResults = ner.results;
      const engineStarted = performance.now();
      const entities = this.pii.detect(dto.text, options);
      this.telemetry.recordDetector(
        'regex_engine',
        performance.now() - engineStarted,
      );
      this.billing.settle(hold, {
        appId: appIdHeader ?? '',
        endpoint: '/detect',
        text: dto.text,
      });
      return { entities };
    } catch (cause) {
      this.billing.release(hold);
      this.telemetry.recordError('/detect', cause, appIdHeader ?? '');
      throw cause;
    }
  }

  deanonymize(
    dto: DeanonymizeDto,
    appIdHeader?: string,
    access: SessionAccess = {},
  ) {
    const appId = appIdHeader ?? '';
    const span = this.telemetry.startSpan('pii_shield.deanonymize', {
      'pii.record_id': dto.id,
      'app.id': appId,
    });

    try {
      const app = this.resolveApp(appIdHeader);
      if (app && !app.settings.restoreEnabled) {
        throw new ForbiddenException(
          'Restoration is disabled for this application.',
        );
      }

      const record = this.sessions.get(dto.id, access);
      if (!record) {
        throw new NotFoundException(
          `No anonymization session found for id '${dto.id}'. Sessions expire after ${this.sessions.ttl} seconds.`,
        );
      }
      if (appIdHeader && record.appId && record.appId !== appIdHeader) {
        throw new ForbiddenException(
          'Anonymization session does not belong to this application.',
        );
      }

      const text = this.pii.deanonymize(
        dto.text,
        mappingsIssuedIn(record.anonymizedText, record.entityMapping) ?? {},
        dto.includeHashed
          ? mappingsIssuedIn(record.anonymizedText, record.hashMapping)
          : undefined,
        dto.includeEncrypted
          ? mappingsIssuedIn(record.anonymizedText, record.encryptMapping)
          : undefined,
      );
      span.setAttribute(
        'pii.placeholders_count',
        Object.keys(record.entityMapping).length,
      );
      this.telemetry.recordDeanonymize(appId);
      return { text, id: dto.id };
    } catch (cause) {
      this.telemetry.recordError('/deanonymize', cause, appId);
      this.telemetry.recordSpanException(span, cause);
      throw cause;
    } finally {
      span.end();
    }
  }

  private resolveApp(appIdHeader?: string): AppResponse | null {
    if (!appIdHeader) return null;
    const app = this.apps.find(appIdHeader);
    if (!app)
      throw new NotFoundException(`Application '${appIdHeader}' not found.`);
    return app;
  }

  private optionsFor(
    dto: AnonymizeDto,
    app: AppResponse | null,
    policy: EffectivePolicy,
  ): AnonymizeOptions {
    return buildPrivacyOptions({
      app,
      policy,
      recognizers: this.registry.recognizersForCurrentProject(),
      baseRecognizers: this.pii.baseRecognizers,
      baseScoreThreshold: this.pii.scoreThreshold,
      requestAllowList: dto.allowList,
      requestEntityTypeAllowList: dto.entityTypeAllowList,
    });
  }

  /** Mandatory recognizers run even if an override disabled them. */
  private recognizersFor(policy: EffectivePolicy): Recognizer[] {
    return recognizersForPolicy({
      policy,
      recognizers: this.registry.recognizersForCurrentProject(),
      baseRecognizers: this.pii.baseRecognizers,
    });
  }

  /** Enforce the policy's minimum fraction of healthy detection backends. */
  private assertCoverage(
    policy: EffectivePolicy,
    app: AppResponse | null,
    failures: number,
  ): void {
    assertDetectionCoverage(
      policy,
      app?.nerBackends?.length ? app.nerBackends : this.ner.backends,
      failures,
    );
  }

  /** Block or quarantine without echoing the sensitive text. */
  private assertNotBlocked(
    policy: EffectivePolicy,
    entities: Array<{ entityType: string }>,
  ): void {
    assertPolicyActions(policy, entities);
  }
}

/**
 * Effective session retention: the shortest non-zero cap from policy and the
 * application. `undefined` = no per-request cap (the global TTL still applies).
 */
export function retentionCap(
  policySeconds: number | undefined,
  appSeconds: number | undefined,
): number | undefined {
  const values = [policySeconds, appSeconds].filter(
    (value): value is number => typeof value === 'number' && value > 0,
  );
  return values.length ? Math.min(...values) : undefined;
}
