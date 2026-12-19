import { Injectable } from '@nestjs/common';
import {
  Attributes,
  Counter,
  Histogram,
  metrics,
  Span,
  trace,
} from '@opentelemetry/api';
import { DetectedEntity } from '@pii-shield/core';
import {
  boundedDetector,
  boundedEndpoint,
  boundedEntityType,
  boundedProvider,
  safeErrorAttributes,
} from './redaction';

/**
 * Thin wrapper over the OpenTelemetry API for PII Shield's own metrics and
 * spans. With no SDK started the API's no-op implementations are returned, so
 * every call is safe and cheap when observability is disabled.
 *
 * Every label is bounded and PII-free (see `redaction.ts`): tenant ids, app
 * ids, custom entity names and error messages never become metric labels.
 */
@Injectable()
export class TelemetryService {
  readonly tracer = trace.getTracer('pii-shield');

  private readonly anonymizeRequests: Counter;
  private readonly deanonymizeRequests: Counter;
  private readonly entitiesDetected: Counter;
  private readonly errors: Counter;
  private readonly anonymizeDuration: Histogram;
  private readonly detectorDuration: Histogram;
  private readonly detectorFailures: Counter;
  private readonly vaultDuration: Histogram;
  private readonly authFailures: Counter;
  private readonly degradedRequests: Counter;
  private readonly tokenUsage: Counter;

  private appCountProvider?: () => number;
  private lastCpuUsage = process.cpuUsage();
  private lastCpuTimestamp = process.hrtime.bigint();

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
    this.detectorDuration = meter.createHistogram('pii.detector.duration', {
      description: 'Time spent in a detection stage',
      unit: 'ms',
    });
    this.detectorFailures = meter.createCounter('pii.detector.failures', {
      description: 'Detection backend failures',
      unit: 'failures',
    });
    this.vaultDuration = meter.createHistogram('pii.vault.duration', {
      description: 'Time spent encrypting/decrypting PII at rest',
      unit: 'ms',
    });
    this.authFailures = meter.createCounter('pii.auth.failures', {
      description: 'Rejected authentication/authorization attempts',
      unit: 'failures',
    });
    this.degradedRequests = meter.createCounter('pii.requests.degraded', {
      description: 'Requests served with a failed optional detector',
    });
    this.tokenUsage = meter.createCounter('pii.tokens', {
      description: 'Metered tokens by direction and provider',
      unit: 'tokens',
    });

    meter
      .createObservableGauge('pii.registered.apps', {
        description: 'Number of registered applications',
      })
      .addCallback((observer) => {
        if (this.appCountProvider) observer.observe(this.appCountProvider());
      });

    meter
      .createObservableGauge('process.memory.usage', {
        description: 'Resident process memory',
        unit: 'By',
      })
      .addCallback((observer) => observer.observe(process.memoryUsage().rss));

    meter
      .createObservableGauge('process.cpu.utilization', {
        description: 'Process CPU utilization since the last observation',
        unit: '1',
      })
      .addCallback((observer) => {
        const current = process.cpuUsage();
        const now = process.hrtime.bigint();
        const elapsedMicros = Number(now - this.lastCpuTimestamp) / 1000;
        if (elapsedMicros <= 0) return;
        const usedMicros =
          current.user -
          this.lastCpuUsage.user +
          (current.system - this.lastCpuUsage.system);
        this.lastCpuUsage = current;
        this.lastCpuTimestamp = now;
        observer.observe(Math.min(1, Math.max(0, usedMicros / elapsedMicros)));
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
    const labels = {
      endpoint: '/anonymize_unique',
      app_configured: appId ? 'true' : 'false',
    };
    this.anonymizeRequests.add(1, labels);
    this.anonymizeDuration.record(durationMs, {
      app_configured: labels.app_configured,
    });
    for (const entity of entities) {
      this.entitiesDetected.add(1, {
        endpoint: '/anonymize_unique',
        entity_type: boundedEntityType(entity.entityType),
      });
    }
  }

  recordDeanonymize(appId: string): void {
    this.deanonymizeRequests.add(1, {
      endpoint: '/deanonymize',
      app_configured: appId ? 'true' : 'false',
    });
  }

  recordDetector(detector: string, durationMs: number): void {
    this.detectorDuration.record(durationMs, {
      detector: boundedDetector(detector),
    });
  }

  recordDetectorFailure(detector: string): void {
    this.detectorFailures.add(1, { detector: boundedDetector(detector) });
  }

  recordDegradedRequest(endpoint: string): void {
    this.degradedRequests.add(1, { endpoint: boundedEndpoint(endpoint) });
  }

  recordVaultOperation(
    operation: 'encrypt' | 'decrypt',
    durationMs: number,
  ): void {
    this.vaultDuration.record(durationMs, { operation });
  }

  recordAuthFailure(
    reason: 'unauthenticated' | 'forbidden' | 'invalid_token',
  ): void {
    this.authFailures.add(1, { reason });
  }

  recordTokenUsage(
    endpoint: string,
    inputTokens: number,
    outputTokens: number,
    provider: string,
  ): void {
    const labels = {
      endpoint: boundedEndpoint(endpoint),
      provider: boundedProvider(provider),
    };
    if (inputTokens > 0) {
      this.tokenUsage.add(inputTokens, { ...labels, direction: 'input' });
    }
    if (outputTokens > 0) {
      this.tokenUsage.add(outputTokens, { ...labels, direction: 'output' });
    }
  }

  recordError(endpoint: string, error: unknown, _appId = ''): void {
    const attributes = safeErrorAttributes(error);
    this.errors.add(1, {
      endpoint: boundedEndpoint(endpoint),
      status_code: String(attributes.status ?? 500),
      error_type: attributes.name,
    });
  }

  /** Record an exception without its message or stack (both may hold PII). */
  recordSpanException(span: Span, error: unknown): void {
    const attributes = safeErrorAttributes(error);
    span.setAttributes({
      'exception.type': attributes.name,
      ...(attributes.code ? { 'exception.code': attributes.code } : {}),
    });
    span.recordException({ name: attributes.name, message: 'redacted' });
  }
}
