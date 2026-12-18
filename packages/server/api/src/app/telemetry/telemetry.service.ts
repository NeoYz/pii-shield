import { Injectable } from '@nestjs/common';
import {
  Attributes,
  Counter,
  Histogram,
  metrics,
  Span,
  trace,
} from '@opentelemetry/api';
import { DetectedEntity } from '../pii/engine/types';

/**
 * Thin wrapper over the OpenTelemetry API for PII Shield's own metrics and
 * spans. With no SDK started the API's no-op implementations are returned, so
 * every call is safe and cheap when observability is disabled.
 */
@Injectable()
export class TelemetryService {
  readonly tracer = trace.getTracer('pii-shield');

  private readonly anonymizeRequests: Counter;
  private readonly deanonymizeRequests: Counter;
  private readonly entitiesDetected: Counter;
  private readonly errors: Counter;
  private readonly anonymizeDuration: Histogram;

  private appCountProvider?: () => number;

  constructor() {
    const meter = metrics.getMeter('pii-shield');
    this.anonymizeRequests = meter.createCounter('pii.anonymize.requests', {
      description: 'Total anonymization requests',
    });
    this.deanonymizeRequests = meter.createCounter('pii.deanonymize.requests', {
      description: 'Total de-anonymization requests',
    });
    this.entitiesDetected = meter.createCounter('pii.entities.detected', {
      description: 'PII entities detected across all requests',
      unit: 'entities',
    });
    this.errors = meter.createCounter('pii.errors', {
      description: 'Total errors by endpoint and type',
      unit: 'errors',
    });
    this.anonymizeDuration = meter.createHistogram('pii.anonymize.duration', {
      description: 'Time spent detecting + anonymizing',
      unit: 'ms',
    });

    meter
      .createObservableGauge('pii.registered.apps', {
        description: 'Number of registered applications',
      })
      .addCallback((observer) => {
        if (this.appCountProvider) observer.observe(this.appCountProvider());
      });
  }

  /** AppsService registers a callback so the gauge always reads the live count. */
  setAppCountProvider(provider: () => number): void {
    this.appCountProvider = provider;
  }

  startSpan(name: string, attributes: Attributes = {}): Span {
    return this.tracer.startSpan(name, { attributes });
  }

  recordAnonymize(
    entities: DetectedEntity[],
    appId: string,
    durationMs: number,
  ): void {
    this.anonymizeRequests.add(1, {
      endpoint: '/anonymize_unique',
      app_id: appId,
    });
    this.anonymizeDuration.record(durationMs, { app_id: appId });
    for (const entity of entities) {
      this.entitiesDetected.add(1, {
        endpoint: '/anonymize_unique',
        entity_type: entity.entityType,
        app_id: appId,
      });
    }
  }

  recordDeanonymize(appId: string): void {
    this.deanonymizeRequests.add(1, {
      endpoint: '/deanonymize',
      app_id: appId,
    });
  }

  recordError(endpoint: string, error: unknown, appId = ''): void {
    const status = (error as { status?: number }).status ?? 500;
    this.errors.add(1, {
      endpoint,
      status_code: String(status),
      error_type: status >= 500 ? 'internal' : 'client',
      app_id: appId,
    });
  }
}
