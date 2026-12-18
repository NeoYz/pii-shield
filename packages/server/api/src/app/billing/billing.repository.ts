import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service';
import { TenantService } from '../projects/tenant.service';
import { UsageEvent } from './billing.models';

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
}
