import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service';
import { TenantService } from '../projects/tenant.service';
import { UsageEvent } from './billing.models';

export interface QuotaReservation {
  id: string;
  projectId: string;
  appId: string;
  endpoint: string;
  estimatedTokens: number;
  status: 'reserved' | 'settled' | 'released';
  createdAt: string;
  expiresAt: number;
  settledAt: string | null;
}

interface QuotaReservationRow {
  id: string;
  projectId: string;
  appId: string;
  endpoint: string;
  estimatedTokens: number;
  status: QuotaReservation['status'];
  createdAt: string;
  expiresAt: number;
  settledAt: string | null;
}

export interface ReserveQuotaInput {
  projectId: string;
  appId: string;
  endpoint: string;
  estimatedTokens: number;
  monthlyLimit: number;
  periodStart: string;
  ttlSeconds: number;
}

export interface SettleQuotaInput {
  projectId: string;
  provider: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

@Injectable()
export class BillingRepository {
  constructor(
    private readonly database: DatabaseService,
    private readonly tenant: TenantService = new TenantService(),
  ) {}

  insert(input: {
    appId: string;
    endpoint: string;
    provider: string;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
  }): UsageEvent {
    const event: UsageEvent = {
      id: randomUUID(),
      ...input,
      createdAt: new Date().toISOString(),
    };
    this.database.db
      .prepare(
        `INSERT INTO usage_events
           (id, app_id, endpoint, provider, input_tokens, output_tokens, cost_usd, created_at, project_id)
         VALUES (@id, @appId, @endpoint, @provider, @inputTokens, @outputTokens, @costUsd, @createdAt, @projectId)`,
      )
      .run({ ...event, projectId: this.tenant.projectId });
    return event;
  }

  findSince(sinceIso: string): UsageEvent[] {
    return this.database.db
      .prepare(
        `SELECT id, app_id AS appId, endpoint, provider, input_tokens AS inputTokens,
                output_tokens AS outputTokens, cost_usd AS costUsd, created_at AS createdAt
         FROM usage_events WHERE project_id = ? AND created_at >= ? ORDER BY created_at DESC`,
      )
      .all(this.tenant.projectId, sinceIso) as UsageEvent[];
  }

  findRecent(limit: number): UsageEvent[] {
    return this.database.db
      .prepare(
        `SELECT id, app_id AS appId, endpoint, provider, input_tokens AS inputTokens,
                output_tokens AS outputTokens, cost_usd AS costUsd, created_at AS createdAt
         FROM usage_events WHERE project_id = ? ORDER BY created_at DESC LIMIT ?`,
      )
      .all(
        this.tenant.projectId,
        Math.min(Math.max(limit, 1), 500),
      ) as UsageEvent[];
  }

  /** Tokens already metered in the period (committed usage). */
  usageTokensSince(projectId: string, sinceIso: string): number {
    const row = this.database.db
      .prepare(
        `SELECT COALESCE(SUM(input_tokens + output_tokens), 0) AS total
         FROM usage_events WHERE project_id = ? AND created_at >= ?`,
      )
      .get(projectId, sinceIso) as { total: number };
    return row.total;
  }

  /** Tokens held by unexpired, unsettled reservations. */
  reservedTokens(projectId: string, nowSeconds: number): number {
    const row = this.database.db
      .prepare(
        `SELECT COALESCE(SUM(estimated_tokens), 0) AS total
         FROM quota_reservations
         WHERE project_id = ? AND status = 'reserved' AND expires_at >= ?`,
      )
      .get(projectId, nowSeconds) as { total: number };
    return row.total;
  }

  /**
   * Atomically check the monthly cap and reserve tokens. Returns null when
   * the request would exceed the limit (caller maps that to HTTP 402).
   *
   * `IMMEDIATE` takes the SQLite write lock before reading, so two concurrent
   * requests cannot both observe the same headroom.
   */
  reserve(input: ReserveQuotaInput): QuotaReservation | null {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const timestamp = new Date().toISOString();
    const run = this.database.db.transaction((): QuotaReservation | null => {
      this.database.db
        .prepare(
          `DELETE FROM quota_reservations
           WHERE status = 'reserved' AND expires_at < ?`,
        )
        .run(nowSeconds);

      const used = this.usageTokensSince(input.projectId, input.periodStart);
      const reserved = this.reservedTokens(input.projectId, nowSeconds);
      if (used + reserved + input.estimatedTokens > input.monthlyLimit) {
        return null;
      }

      const reservation: QuotaReservation = {
        id: randomUUID(),
        projectId: input.projectId,
        appId: input.appId,
        endpoint: input.endpoint,
        estimatedTokens: input.estimatedTokens,
        status: 'reserved',
        createdAt: timestamp,
        expiresAt: nowSeconds + Math.max(60, input.ttlSeconds),
        settledAt: null,
      };
      this.database.db
        .prepare(
          `INSERT INTO quota_reservations
             (id, project_id, app_id, endpoint, estimated_tokens, status, created_at, expires_at)
           VALUES (@id, @projectId, @appId, @endpoint, @estimatedTokens, @status, @createdAt, @expiresAt)`,
        )
        .run(reservation);
      return reservation;
    });
    return run.immediate();
  }

  /**
   * Convert a reservation into a usage event. Idempotent: a second call for
   * the same reservation (or an expired/released one) returns null instead of
   * double-billing.
   */
  settle(reservationId: string, input: SettleQuotaInput): UsageEvent | null {
    const run = this.database.db.transaction((): UsageEvent | null => {
      const reservation = this.database.db
        .prepare(
          `SELECT id, project_id AS projectId, app_id AS appId, endpoint
           FROM quota_reservations
           WHERE id = ? AND project_id = ? AND status = 'reserved'`,
        )
        .get(reservationId, input.projectId) as
        | Pick<QuotaReservationRow, 'id' | 'projectId' | 'appId' | 'endpoint'>
        | undefined;
      if (!reservation) return null;

      const event: UsageEvent = {
        id: randomUUID(),
        appId: reservation.appId,
        endpoint: reservation.endpoint,
        provider: input.provider,
        inputTokens: Math.max(0, Math.floor(input.inputTokens)),
        outputTokens: Math.max(0, Math.floor(input.outputTokens)),
        costUsd: input.costUsd,
        createdAt: new Date().toISOString(),
      };
      this.database.db
        .prepare(
          `UPDATE quota_reservations SET status = 'settled', settled_at = ?
           WHERE id = ? AND status = 'reserved'`,
        )
        .run(event.createdAt, reservationId);
      this.database.db
        .prepare(
          `INSERT INTO usage_events
             (id, app_id, endpoint, provider, input_tokens, output_tokens, cost_usd, created_at, project_id)
           VALUES (@id, @appId, @endpoint, @provider, @inputTokens, @outputTokens, @costUsd, @createdAt, @projectId)`,
        )
        .run({ ...event, projectId: reservation.projectId });
      return event;
    });
    return run.immediate();
  }

  release(reservationId: string, projectId: string): boolean {
    return (
      this.database.db
        .prepare(
          `UPDATE quota_reservations SET status = 'released', settled_at = ?
           WHERE id = ? AND project_id = ? AND status = 'reserved'`,
        )
        .run(new Date().toISOString(), reservationId, projectId).changes > 0
    );
  }
}
