import { Injectable, NotFoundException } from '@nestjs/common';
import { PiiService } from '../pii/pii.service';
import { AppsService } from '../apps/apps.service';
import { SessionsRepository } from '../sessions/sessions.repository';
import { AnonymizeDto, DeanonymizeDto, DetectDto } from './anonymize.dto';
import { AnonymizeOptions, Strategy } from '../pii/engine/types';
import { TelemetryService } from '../telemetry/telemetry.service';
import { NerCoordinator } from '../pii/recognizers/ner-coordinator';
import { AppResponse } from '../apps/apps.dto';
import { BillingService } from '../billing/billing.service';
import { RecognizerRegistryService } from '../recognizers/recognizer-registry.service';
import { NerModelService } from '../pii/ner-model.service';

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
  ) {}

  async anonymize(dto: AnonymizeDto, appIdHeader?: string) {
    const appId = appIdHeader ?? '';
    const span = this.telemetry.startSpan('pii_shield.anonymize', {
      'pii.language': dto.language ?? 'en',
      'app.id': appId,
    });
    const started = performance.now();

    try {
      this.billing.assertWithinLimit();
      const app = this.resolveApp(appIdHeader);
      const options = this.optionsFor(dto, app);
      options.recognizers = this.registry.recognizersForCurrentProject();
      const extraEntities = await this.ner.analyze(
        dto.text,
        app?.nerBackends,
        this.nerModels.current,
      );
      if (extraEntities.length) options.additionalResults = extraEntities;
      span.setAttribute('pii.async_ner_entities', extraEntities.length);

      const result = this.pii.anonymize(dto.text, options);

      const session = this.sessions.save({
        appId,
        originalText: dto.text,
        anonymizedText: result.anonymizedText,
        entityMapping: result.entityMapping,
        hashMapping: result.hashMapping,
        encryptMapping: result.encryptMapping,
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
      this.billing.record({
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
      this.telemetry.recordError('/anonymize_unique', cause, appId);
      span.recordException(cause as Error);
      throw cause;
    } finally {
      span.end();
    }
  }

  async detect(dto: DetectDto, appIdHeader?: string) {
    try {
      this.billing.assertWithinLimit();
      const app = this.resolveApp(appIdHeader);
      const options = this.optionsFor(dto, app);
      options.recognizers = this.registry.recognizersForCurrentProject();
      const extraEntities = await this.ner.analyze(
        dto.text,
        app?.nerBackends,
        this.nerModels.current,
      );
      if (extraEntities.length) options.additionalResults = extraEntities;
      const entities = this.pii.detect(dto.text, options);
      this.billing.record({
        appId: appIdHeader ?? '',
        endpoint: '/detect',
        text: dto.text,
      });
      return { entities };
    } catch (cause) {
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

      const text = this.pii.deanonymize(
        dto.text,
        record.entityMapping,
        dto.includeHashed ? record.hashMapping : undefined,
        dto.includeEncrypted ? record.encryptMapping : undefined,
      );
      span.setAttribute(
        'pii.placeholders_count',
        Object.keys(record.entityMapping).length,
      );
      this.telemetry.recordDeanonymize(appId);
      return { text, id: dto.id };
    } catch (cause) {
      this.telemetry.recordError('/deanonymize', cause, appId);
      span.recordException(cause as Error);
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
  ): AnonymizeOptions {
    const allowList = [...(dto.allowList ?? []), ...(app?.allowList ?? [])];
    const entityTypeAllowList = [
      ...new Set([
        ...(dto.entityTypeAllowList ?? []),
        ...(app?.entityTypeAllowList ?? []),
      ]),
    ];

    return {
      allowList,
      entityTypeAllowList,
      entityKeywordAllowList: app?.entityKeywordAllowList ?? {},
      strategies: (app?.config ?? {}) as Record<string, Strategy>,
    };
  }
}
