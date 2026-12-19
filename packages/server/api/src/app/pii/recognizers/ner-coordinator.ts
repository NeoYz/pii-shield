import { Inject, Injectable, Logger } from '@nestjs/common';
import { NerBackend, RecognizerResult } from '@pii-shield/core';
import { TelemetryService } from '../../telemetry/telemetry.service';
import { NER_BACKENDS } from './ner-backends';

export type NerBackendId = string;

const STRICT_ENV: Record<string, string> = {
  llm: 'LLM_NER_STRICT',
  transformers: 'TRANSFORMERS_NER_STRICT',
  presidio: 'PRESIDIO_NER_STRICT',
};

export class NerBackendFailureError extends Error {
  constructor(
    readonly failures: Array<{ backend: NerBackendId; message: string }>,
  ) {
    super(
      `Required NER backend(s) failed: ${failures
        .map((failure) => `${failure.backend} (${failure.message})`)
        .join(', ')}`,
    );
    this.name = 'NerBackendFailureError';
  }
}

export interface NerRunReport {
  results: RecognizerResult[];
  failures: Array<{ backend: NerBackendId; message: string }>;
}

/**
 * Runs every enabled async NER backend in parallel and merges the spans.
 *
 * Depends only on the `NerBackend` contract, so new backends (regional
 * models, MCP-based detectors) plug in without changing this class.
 *
 * Failures are never silently treated as "no entities":
 * - in non-strict mode they are logged, counted and reported as degraded;
 * - in strict mode (global `NER_STRICT` or the backend-specific
 *   `*_NER_STRICT` flag) any failure aborts the request, so mandatory
 *   detection can never silently succeed with fewer detectors.
 */
@Injectable()
export class NerCoordinator {
  private readonly logger = new Logger(NerCoordinator.name);

  constructor(
    @Inject(NER_BACKENDS) private readonly backendList: NerBackend[],
    private readonly telemetry?: TelemetryService,
  ) {}

  /** Global availability of every backend (for the admin UI). */
  get status(): Array<{ id: NerBackendId; enabled: boolean }> {
    return this.backendList.map((backend) => ({
      id: backend.id,
      enabled: backend.enabled,
    }));
  }

  /** Backends enabled globally. */
  get backends(): string[] {
    return this.status
      .filter((backend) => backend.enabled)
      .map((backend) => backend.id);
  }

  /** Readiness detail for /ready and the admin console. */
  readiness(): Array<{
    id: NerBackendId;
    enabled: boolean;
    status: string;
    model?: string;
  }> {
    return this.backendList.map((backend) => ({
      id: backend.id,
      enabled: backend.enabled,
      status:
        backend.readiness?.().status ??
        (backend.enabled ? 'unloaded' : 'disabled'),
      ...(backend.readiness?.().model
        ? { model: backend.readiness?.().model }
        : {}),
    }));
  }

  async analyze(
    text: string,
    requested?: string[],
    transformersModel?: string,
    options: { strict?: boolean; timeoutMs?: number } = {},
  ): Promise<RecognizerResult[]> {
    return (
      await this.analyzeDetailed(text, requested, transformersModel, options)
    ).results;
  }

  /** Like {@link analyze}, but reports which backends failed. */
  async analyzeDetailed(
    text: string,
    requested?: string[],
    transformersModel?: string,
    options: { strict?: boolean; timeoutMs?: number } = {},
  ): Promise<NerRunReport> {
    const selected = requested && requested.length ? new Set(requested) : null;
    const known = new Map(
      this.backendList.map((backend) => [backend.id, backend]),
    );
    const active = this.backendList.filter(
      (backend) => backend.enabled && (!selected || selected.has(backend.id)),
    );
    // A requested backend that is disabled or unknown is a failure, not a
    // silent omission: mandatory NER must never degrade to regex-only.
    const unavailable = (requested ?? [])
      .filter((id) => !known.get(id)?.enabled)
      .map((id) => ({
        backend: id,
        message: known.has(id)
          ? 'backend is disabled'
          : 'backend is not configured',
      }));
    if (active.length === 0 && unavailable.length === 0) {
      return { results: [], failures: [] };
    }

    const timeoutMs = options.timeoutMs ?? timeoutFromEnv();
    const settled = await Promise.allSettled(
      active.map((backend) =>
        withTimeout(backend.analyze(text, transformersModel), timeoutMs),
      ),
    );

    const results: RecognizerResult[] = [];
    const failures: Array<{ backend: NerBackendId; message: string }> = [
      ...unavailable,
    ];
    settled.forEach((outcome, index) => {
      const id = active[index].id;
      if (outcome.status === 'fulfilled') {
        results.push(...outcome.value);
      } else {
        const message =
          outcome.reason instanceof Error
            ? outcome.reason.message
            : String(outcome.reason);
        failures.push({ backend: id, message });
        this.telemetry?.recordDetectorFailure(id);
        this.logger.warn(`NER backend '${id}' failed: ${message}`);
      }
    });

    const required = failures.filter(
      (failure) =>
        options.strict ||
        isStrict(failure.backend) ||
        process.env.NER_STRICT === 'true',
    );
    if (required.length) throw new NerBackendFailureError(required);
    return { results, failures };
  }
}

function isStrict(id: NerBackendId): boolean {
  const variable = STRICT_ENV[id];
  return variable
    ? (process.env[variable] ?? 'false').toLowerCase() === 'true'
    : false;
}

function timeoutFromEnv(): number {
  const value = Number(process.env.NER_TIMEOUT_MS);
  return Number.isFinite(value) && value > 0 ? value : 20_000;
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`NER backend timed out after ${ms}ms`)),
          ms,
        );
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
