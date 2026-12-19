import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PiiService } from '../pii/pii.service';
import { AppsService } from '../apps/apps.service';
import { SessionsRepository } from '../sessions/sessions.repository';
import { AnonymizeDto, DeanonymizeDto, DetectDto } from './anonymize.dto';
import { AnonymizeOptions, Recognizer, Strategy } from '@pii-shield/core';
import { TelemetryService } from '../telemetry/telemetry.service';
import { NerCoordinator } from '../pii/recognizers/ner-coordinator';
import { AppResponse } from '../apps/apps.dto';
import { BillingService, QuotaHold } from '../billing/billing.service';
import { RecognizerRegistryService } from '../recognizers/recognizer-registry.service';
import { NerModelService } from '../pii/ner-model.service';
import { PolicyService } from '../policy/policy.service';
import { EffectivePolicy } from '../policy/policy-engine';
import { STRATEGY_STRENGTH } from '../policy/policy.models';

/**
 * A request may only *narrow* an administrator-defined allow-list. When the
 * application policy defines none, the request is free to provide one; when
 * it does, request entries outside it are ignored (a caller must never be
 * able to exempt an entity the admin required to be anonymized).
 */
export function narrowAllowList(
  administrator: string[],
  requested: string[],
): string[] {
  if (!administrator.length) return requested;
  const allowed = new Set(administrator.map((item) => item.toLowerCase()));
  return requested.filter((item) => allowed.has(item.toLowerCase()));
}

export function narrowTypeAllowList(
  administrator: string[],
  requested: string[],
): string[] {
  if (!administrator.length) return requested;
  const allowed = new Set(administrator);
  return requested.filter((item) => allowed.has(item));
}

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

  async anonymize(dto: AnonymizeDto, appIdHeader?: string) {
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
      const ner = await this.ner.analyzeDetailed(
        dto.text,
        app?.nerBackends,
        this.nerModels.current,
      );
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
        anonymizedText: result.anonymizedText,
        entityMapping: result.entityMapping,
        hashMapping: result.hashMapping,
        encryptMapping: result.encryptMapping,
        ttlSeconds: policy.maxRetentionSeconds,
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
      const ner = await this.ner.analyzeDetailed(
        dto.text,
        app?.nerBackends,
        this.nerModels.current,
      );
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

  deanonymize(dto: DeanonymizeDto, appIdHeader?: string) {
    const appId = appIdHeader ?? '';
    const span = this.telemetry.startSpan('pii_shield.deanonymize', {
      'pii.record_id': dto.id,
      'app.id': appId,
    });

    try {
      this.resolveApp(appIdHeader);

      const record = this.sessions.get(dto.id);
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
    let allowList = [
      ...(app?.allowList ?? []),
      ...narrowAllowList(app?.allowList ?? [], dto.allowList ?? []),
    ];
    if (policy.allowList !== undefined) {
      const permitted = new Set(
        policy.allowList.map((item) => item.toLowerCase()),
      );
      allowList = allowList.filter((item) => permitted.has(item.toLowerCase()));
    }

    let entityTypeAllowList = [
      ...new Set([
        ...(app?.entityTypeAllowList ?? []),
        ...narrowTypeAllowList(
          app?.entityTypeAllowList ?? [],
          dto.entityTypeAllowList ?? [],
        ),
      ]),
    ];
    if (policy.entityTypeAllowList !== undefined) {
      const permitted = new Set(policy.entityTypeAllowList);
      entityTypeAllowList = entityTypeAllowList.filter((item) =>
        permitted.has(item),
      );
    }

    // Never let a lower layer weaken a configured strategy.
    const strategies: Record<string, Strategy> = {
      ...((app?.config ?? {}) as Record<string, Strategy>),
    };
    for (const [entity, strategy] of Object.entries(policy.strategies)) {
      const existing = strategies[entity];
      if (
        !existing ||
        STRATEGY_STRENGTH[strategy] > STRATEGY_STRENGTH[existing]
      ) {
        strategies[entity] = strategy;
      }
    }

    const floor = this.pii.scoreThreshold;
    const configuredThreshold = Math.max(
      policy.defaultConfidenceThreshold ?? 0,
      policy.scoreThreshold ?? 0,
    );
    const entityThresholds = Object.fromEntries(
      Object.entries(policy.confidenceThresholds).map(([entity, value]) => [
        entity,
        Math.max(value, floor),
      ]),
    );

    return {
      allowList,
      entityTypeAllowList,
      entityKeywordAllowList: app?.entityKeywordAllowList ?? {},
      strategies,
      ...(configuredThreshold > 0
        ? { scoreThreshold: Math.max(configuredThreshold, floor) }
        : {}),
      ...(Object.keys(entityThresholds).length ? { entityThresholds } : {}),
    };
  }

  /** Mandatory recognizers run even if an override disabled them. */
  private recognizersFor(policy: EffectivePolicy): Recognizer[] {
    const recognizers = this.registry.recognizersForCurrentProject();
    for (const name of policy.mandatoryRecognizers) {
      if (recognizers.some((recognizer) => recognizer.name === name)) continue;
      const base = this.pii.baseRecognizers.find(
        (recognizer) => recognizer.name === name,
      );
      if (!base) {
        throw new BadRequestException(
          `Mandatory recognizer '${name}' is not available in this deployment.`,
        );
      }
      recognizers.push(base);
    }
    return recognizers;
  }

  /** Enforce the policy's minimum fraction of healthy detection backends. */
  private assertCoverage(
    policy: EffectivePolicy,
    app: AppResponse | null,
    failures: number,
  ): void {
    const required = policy.minimumDetectionCoverage ?? 0;
    if (required <= 0) return;
    const requested = app?.nerBackends?.length
      ? app.nerBackends
      : this.ner.backends;
    if (!requested.length) return;
    const succeeded = Math.max(0, requested.length - failures);
    if (succeeded / requested.length < required) {
      throw new ServiceUnavailableException(
        `Required detection coverage not met (${succeeded}/${requested.length} backends healthy, policy requires ${(required * 100).toFixed(0)}%).`,
      );
    }
  }

  /** Block the request without echoing the sensitive text. */
  private assertNotBlocked(
    policy: EffectivePolicy,
    entities: Array<{ entityType: string }>,
  ): void {
    const blocked = [
      ...new Set(
        entities
          .map((entity) => entity.entityType)
          .filter((entityType) => policy.actions[entityType] === 'block'),
      ),
    ];
    if (!blocked.length) return;
    throw new HttpException(
      {
        message: 'Request blocked by privacy policy.',
        entityTypes: blocked,
        statusCode: 422,
      },
      422,
    );
  }
}
