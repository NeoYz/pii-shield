import test from 'node:test';
import assert from 'node:assert/strict';
import { initTelemetry } from '../src/app/telemetry/telemetry';
import { TelemetryService } from '../src/app/telemetry/telemetry.service';

test('telemetry is a no-op when OTEL_ENABLED is not true', () => {
  const previous = process.env.OTEL_ENABLED;
  process.env.OTEL_ENABLED = 'false';
  try {
    assert.doesNotThrow(() => initTelemetry());
    const service = new TelemetryService();
    service.setAppCountProvider(() => 3);
    assert.doesNotThrow(() => {
      service.recordAnonymize(
        [
          {
            entityType: 'PERSON',
            start: 0,
            end: 4,
            score: 0.9,
            text: 'Rahul',
          },
        ],
        'app-1',
        12.5,
      );
      service.recordDeanonymize('app-1');
      service.recordDetector('async_ner', 4.2);
      service.recordDetectorFailure('presidio');
      service.recordDegradedRequest('/proxy/chat');
      service.recordVaultOperation('encrypt', 0.4);
      service.recordAuthFailure('forbidden');
      service.recordTokenUsage('/proxy/chat', 10, 5, 'ollama');
      service.recordError('/anonymize_unique', new Error('boom'));
      const span = service.startSpan('test-span', { key: 'value' });
      service.recordSpanException(span, new Error('Rahul Sharma 9876543210'));
      span.end();
    });
  } finally {
    if (previous === undefined) delete process.env.OTEL_ENABLED;
    else process.env.OTEL_ENABLED = previous;
  }
});
