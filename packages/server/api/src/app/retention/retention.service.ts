import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { SettingsRepository } from '../settings/settings.repository';
import { AuditService } from '../audit/audit.service';

export interface RetentionSettings {
  auditDays: number;
  usageDays: number;
}

export interface RetentionResult {
  sessions: number;
  auditLog: number;
  usageEvents: number;
  refreshTokens: number;
  passwordResetTokens: number;
  invitations: number;
}

const AUDIT_KEY = 'retention.auditDays';
const USAGE_KEY = 'retention.usageDays';
const RUN_INTERVAL_MS = 6 * 60 * 60 * 1000;

@Injectable()
export class RetentionService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly database: DatabaseService,
    private readonly settings: SettingsRepository,
    private readonly audit: AuditService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => this.run(), RUN_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  getSettings(): RetentionSettings {
    return {
      auditDays: this.days(AUDIT_KEY, 365),
      usageDays: this.days(USAGE_KEY, 365),
    };
  }

  updateSettings(
    input: Partial<RetentionSettings>,
    actor: string,
  ): RetentionSettings {
    if (input.auditDays !== undefined) {
      this.settings.set(
        AUDIT_KEY,
        String(Math.max(1, Math.floor(input.auditDays))),
      );
    }
    if (input.usageDays !== undefined) {
      this.settings.set(
        USAGE_KEY,
        String(Math.max(1, Math.floor(input.usageDays))),
      );
    }
    const next = this.getSettings();
    this.audit.record(
      'RETENTION_SETTINGS_UPDATED',
      'retention',
      '',
      next,
      actor,
    );
    return next;
  }

  /** Delete expired/old rows. Runs every 6h and on demand from the panel. */
  run(): RetentionResult {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const { auditDays, usageDays } = this.getSettings();
    const db = this.database.db;

    const result: RetentionResult = {
      sessions:
        db
          .prepare(
            'DELETE FROM sessions WHERE expires_at IS NOT NULL AND expires_at < ?',
          )
          .run(nowSeconds).changes +
        db
          .prepare(
            'DELETE FROM sessions WHERE expires_at IS NULL AND created_at < ?',
          )
          .run(daysAgo(usageDays)).changes,
      auditLog: db
        .prepare('DELETE FROM audit_log WHERE timestamp < ?')
        .run(daysAgo(auditDays)).changes,
      usageEvents: db
        .prepare('DELETE FROM usage_events WHERE created_at < ?')
        .run(daysAgo(usageDays)).changes,
      refreshTokens: db
        .prepare('DELETE FROM refresh_tokens WHERE expires_at < ?')
        .run(nowSeconds).changes,
      passwordResetTokens: db
        .prepare('DELETE FROM password_reset_tokens WHERE expires_at < ?')
        .run(nowSeconds).changes,
      invitations: db
        .prepare('DELETE FROM invitations WHERE expires_at < ?')
        .run(nowSeconds).changes,
    };

    this.audit.record('RETENTION_RUN', 'retention', '', result, 'system');
    return result;
  }

  private days(key: string, fallback: number): number {
    const raw = this.settings.get(key);
    const value = Number(raw ?? fallback);
    return Number.isFinite(value) && value > 0 ? value : fallback;
  }
}

function daysAgo(days: number): string {
  return new Date(Date.now() - days * 24 * 3600 * 1000).toISOString();
}
