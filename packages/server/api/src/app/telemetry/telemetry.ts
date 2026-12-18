import { NodeSDK } from '@opentelemetry/sdk-node';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  ATTR_SERVICE_NAME,
  ATTR_SERVICE_VERSION,
} from '@opentelemetry/semantic-conventions';

let sdk: NodeSDK | null = null;

/**
 * Start OpenTelemetry when `OTEL_ENABLED=true`.
 *
 * Traces and metrics are exported over OTLP/HTTP to
 * `OTEL_EXPORTER_OTLP_ENDPOINT` (default http://localhost:4318), which works
 * with the Grafana LGTM stack, an OTel Collector, or any OTLP backend.
 * A no-op when disabled, so the API runs without any collector.
 */
export function initTelemetry(): void {
  if ((process.env.OTEL_ENABLED ?? 'false').toLowerCase() !== 'true') return;
  if (sdk) return;

  const endpoint = (
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT ?? 'http://localhost:4318'
  ).replace(/\/$/, '');
  const serviceName = process.env.OTEL_SERVICE_NAME ?? 'pii-shield-api';

  sdk = new NodeSDK({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: serviceName,
      [ATTR_SERVICE_VERSION]: '0.1.0',
    }),
    traceExporter: new OTLPTraceExporter({ url: `${endpoint}/v1/traces` }),
    metricReaders: [
      new PeriodicExportingMetricReader({
        exporter: new OTLPMetricExporter({ url: `${endpoint}/v1/metrics` }),
        exportIntervalMillis: Number(
          process.env.OTEL_METRIC_EXPORT_INTERVAL ?? 15000,
        ),
      }),
    ],
    instrumentations: [
      getNodeAutoInstrumentations({
        // Too noisy and expensive: every file read would become a span.
        '@opentelemetry/instrumentation-fs': { enabled: false },
      }),
    ],
  });

  sdk.start();

  const shutdown = () => {
    void sdk?.shutdown().finally(() => process.exit(0));
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

/** Flush and stop the SDK (used by tests / graceful shutdown). */
export async function shutdownTelemetry(): Promise<void> {
  await sdk?.shutdown();
  sdk = null;
}
