import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service';
import { TenantService } from '../projects/tenant.service';

export const AUDIT_ACTIONS = [
  'APP_REGISTERED',
  'APP_DELETED',
  'CONFIG_UPDATED',
  'ALLOW_LIST_UPDATED',
  'ENTITY_TYPE_ALLOW_LIST_UPDATED',
  'ENTITY_KEYWORD_ALLOW_LIST_UPDATED',
  'CUSTOM_RECOGNIZER_CREATED',
  'CUSTOM_RECOGNIZER_UPDATED',
  'CUSTOM_RECOGNIZER_DELETED',
  'RECOGNIZER_OVERRIDE_UPDATED',
  'RECOGNIZER_OVERRIDE_RESET',
  'NER_BACKENDS_UPDATED',
  'FINETUNE_JOB_CREATED',
  'FINETUNE_JOB_CANCELLED',
  'FINETUNE_JOB_DELETED',
  'FINETUNE_MODEL_REGISTERED',
  'FINETUNE_MODEL_DELETED',
  'PLATFORM_APPEARANCE_UPDATED',
  'PLATFORM_PLAN_UPDATED',
  'USER_CREATED',
  'USER_ROLE_UPDATED',
  'USER_STATUS_UPDATED',
  'USER_DELETED',
  'AUTH_SIGNED_UP',
  'AUTH_SIGNED_IN',
  'AUTH_PASSWORD_CHANGED',
  'BILLING_PLAN_UPDATED',
  'BILLING_PRICING_UPDATED',
  'PROJECT_CREATED',
  'PROJECT_MEMBER_ADDED',
  'PROJECT_MEMBER_REMOVED',
  'API_KEY_CREATED',
  'API_KEY_REVOKED',
  'INVITATION_CREATED',
  'INVITATION_ACCEPTED',
  'INVITATION_REVOKED',
  'PASSWORD_RESET_REQUESTED',
  'PASSWORD_RESET',
  'PLATFORM_SETTINGS_UPDATED',
  'PLATFORM_PRESET_APPLIED',
  'RETENTION_RUN',
  'RETENTION_SETTINGS_UPDATED',
  'PROJECT_DATA_EXPORTED',
  'PROJECT_DATA_DELETED',
  'AUTH_REFRESH_REUSE_DETECTED',
  'TOOL_ARGUMENTS_RESTORED',
  'TOOL_ARGUMENTS_RESTORE_DENIED',
  'POLICY_DRAFT_CREATED',
  'POLICY_PUBLISHED',
  'POLICY_ROLLED_BACK',
  'APP_UPDATED',
  'APP_LIFECYCLE_CHANGED',
  'APP_CLONED',
  'APP_SETTINGS_UPDATED',
  'APP_CONFIG_PUBLISHED',
  'APP_CONFIG_DRAFT_SAVED',
  'APP_CONFIG_DRAFT_DISCARDED',
  'APP_CONFIG_ROLLED_BACK',
  'APP_CREDENTIAL_CREATED',
  'APP_CREDENTIAL_REVOKED',
  'APP_CREDENTIAL_ROTATED',
  'APP_TEST_EXECUTED',
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export interface AuditEntry {
  id: string;
  timestamp: string;
  action: string;
  appId: string;
  appName: string;
  details: string;
  actor: string;
}

export interface AuditQuery {
  appId?: string;
  action?: string;
  limit?: number;
}

@Injectable()
export class AuditRepository {
  constructor(
    private readonly database: DatabaseService,
    private readonly tenant: TenantService = new TenantService(),
  ) {}

  insert(entry: AuditEntry): void {
    this.database.db
      .prepare(
        `INSERT INTO audit_log (id, timestamp, action, app_id, app_name, details, actor, project_id)
         VALUES (@id, @timestamp, @action, @appId, @appName, @details, @actor, @projectId)`,
      )
      .run({ ...entry, projectId: this.tenant.projectId });
  }

  find(query: AuditQuery = {}): AuditEntry[] {
    const clauses: string[] = ['project_id = @projectId'];
    const params: Record<string, unknown> = {
      projectId: this.tenant.projectId,
    };
    if (query.appId) {
      clauses.push('app_id = @appId');
      params.appId = query.appId;
    }
    if (query.action) {
      clauses.push('action = @action');
      params.action = query.action;
    }
    const where = `WHERE ${clauses.join(' AND ')}`;
    const limit = Math.min(Math.max(query.limit ?? 100, 1), 1000);
    return this.database.db
      .prepare(
        `SELECT id, timestamp, action, app_id AS appId, app_name AS appName, details, actor
         FROM audit_log ${where} ORDER BY timestamp DESC LIMIT ${limit}`,
      )
      .all(params) as AuditEntry[];
  }
}

@Injectable()
export class AuditService {
  constructor(private readonly repository: AuditRepository) {}

  record(
    action: AuditAction,
    appId: string,
    appName = '',
    details: unknown = '',
    actor = '',
  ): void {
    this.repository.insert({
      id: randomUUID(),
      timestamp: new Date().toISOString(),
      action,
      appId,
      appName,
      details: typeof details === 'string' ? details : JSON.stringify(details),
      actor,
    });
  }

  list(query: AuditQuery = {}): AuditEntry[] {
    return this.repository.find(query);
  }
}
