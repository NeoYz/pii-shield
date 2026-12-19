import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service';
import { TenantService } from '../projects/tenant.service';
import {
  PolicyDocument,
  PolicyScopeType,
  validatePolicyDocument,
} from './policy.models';

export type PolicyVersionStatus = 'draft' | 'published' | 'superseded';

export interface PolicyVersionRecord {
  id: string;
  scopeType: PolicyScopeType;
  scopeId: string;
  projectId: string;
  version: number;
  status: PolicyVersionStatus;
  document: PolicyDocument;
  createdBy: string;
  createdAt: string;
  publishedAt: string | null;
}

interface PolicyVersionRow {
  id: string;
  scopeType: PolicyScopeType;
  scopeId: string;
  projectId: string;
  version: number;
  status: PolicyVersionStatus;
  document: string;
  createdBy: string;
  createdAt: string;
  publishedAt: string | null;
}

const SELECT_POLICY = `
  SELECT id, scope_type AS scopeType, scope_id AS scopeId,
         project_id AS projectId, version, status, document,
         created_by AS createdBy, created_at AS createdAt,
         published_at AS publishedAt
  FROM policy_versions`;

/**
 * Versioned policy storage. Scope ownership (which project may read/write a
 * scope) is enforced by `PolicyService`; every statement here also filters by
 * project for non-platform scopes as defense in depth.
 */
@Injectable()
export class PolicyRepository {
  constructor(
    private readonly database: DatabaseService,
    private readonly tenant: TenantService = new TenantService(),
  ) {}

  list(scopeType: PolicyScopeType, scopeId: string): PolicyVersionRecord[] {
    const rows = this.database.db
      .prepare(
        `${SELECT_POLICY}
         WHERE scope_type = ? AND scope_id = ? ${
           scopeType === 'platform' ? '' : 'AND project_id = ?'
         }
         ORDER BY version DESC`,
      )
      .all(
        ...(scopeType === 'platform'
          ? [scopeType, scopeId]
          : [scopeType, scopeId, this.tenant.projectId]),
      ) as PolicyVersionRow[];
    return rows.map(toRecord);
  }

  findById(id: string): PolicyVersionRecord | null {
    const row = this.database.db
      .prepare(`${SELECT_POLICY} WHERE id = ?`)
      .get(id) as PolicyVersionRow | undefined;
    return row ? toRecord(row) : null;
  }

  findPublished(
    scopeType: PolicyScopeType,
    scopeId: string,
  ): PolicyVersionRecord | null {
    const projectFilter = scopeType === 'platform' ? '' : 'AND project_id = ?';
    const row = this.database.db
      .prepare(
        `${SELECT_POLICY}
         WHERE scope_type = ? AND scope_id = ? AND status = 'published' ${projectFilter}`,
      )
      .get(
        ...(scopeType === 'platform'
          ? [scopeType, scopeId]
          : [scopeType, scopeId, this.tenant.projectId]),
      ) as PolicyVersionRow | undefined;
    return row ? toRecord(row) : null;
  }

  createDraft(input: {
    scopeType: PolicyScopeType;
    scopeId: string;
    document: PolicyDocument;
    actor: string;
  }): PolicyVersionRecord {
    const projectId =
      input.scopeType === 'platform' ? '' : this.tenant.projectId;
    const run = this.database.db.transaction((): string => {
      const next = this.database.db
        .prepare(
          `SELECT COALESCE(MAX(version), 0) + 1 AS version
           FROM policy_versions WHERE scope_type = ? AND scope_id = ?`,
        )
        .get(input.scopeType, input.scopeId) as { version: number };
      const id = randomUUID();
      this.database.db
        .prepare(
          `INSERT INTO policy_versions
             (id, scope_type, scope_id, project_id, version, status, document, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, ?)`,
        )
        .run(
          id,
          input.scopeType,
          input.scopeId,
          projectId,
          next.version,
          JSON.stringify(input.document),
          input.actor,
          new Date().toISOString(),
        );
      return id;
    });
    return this.findById(run.immediate()) as PolicyVersionRecord;
  }

  publish(id: string): PolicyVersionRecord {
    const projectId = this.tenant.projectId;
    const run = this.database.db.transaction((): boolean => {
      const row = this.database.db
        .prepare(
          `SELECT scope_type AS scopeType, scope_id AS scopeId, status
           FROM policy_versions
           WHERE id = ? AND (scope_type = 'platform' OR project_id = ?)`,
        )
        .get(id, projectId) as
        | {
            scopeType: PolicyScopeType;
            scopeId: string;
            status: PolicyVersionStatus;
          }
        | undefined;
      if (!row || row.status === 'published') return false;
      const timestamp = new Date().toISOString();
      this.database.db
        .prepare(
          `UPDATE policy_versions SET status = 'superseded'
           WHERE scope_type = ? AND scope_id = ? AND status = 'published'`,
        )
        .run(row.scopeType, row.scopeId);
      this.database.db
        .prepare(
          `UPDATE policy_versions SET status = 'published', published_at = ?
           WHERE id = ?`,
        )
        .run(timestamp, id);
      return true;
    });
    if (!run.immediate()) {
      throw new Error(`Policy version '${id}' cannot be published.`);
    }
    return this.findById(id) as PolicyVersionRecord;
  }
}

function toRecord(row: PolicyVersionRow): PolicyVersionRecord {
  let document: PolicyDocument;
  try {
    document = validatePolicyDocument(JSON.parse(row.document));
  } catch (cause) {
    // Fail closed: a corrupt policy must not silently become "no policy".
    throw new Error(
      `Stored policy version '${row.id}' is invalid: ${(cause as Error).message}`,
      { cause },
    );
  }
  return { ...row, document };
}
