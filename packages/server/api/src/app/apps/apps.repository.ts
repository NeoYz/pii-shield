import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service';
import { TenantService } from '../projects/tenant.service';
import {
  AppEnvironment,
  AppResponse,
  AppSettings,
  AppStatus,
  AppType,
  DEFAULT_APP_SETTINGS,
  ListApplicationsQueryDto,
} from './apps.dto';
import { DEFAULT_STRATEGIES } from '@pii-shield/core';
import { Strategy } from '@pii-shield/core';

interface AppRow {
  appId: string;
  appName: string;
  config: string;
  allowList: string;
  entityTypeAllowList: string;
  entityKeywordAllowList: string;
  nerBackends: string;
  createdAt: string;
  slug: string | null;
  description: string;
  appType: string;
  environment: string;
  status: string;
  tags: string;
  createdBy: string;
  updatedBy: string;
  updatedAt: string | null;
  configVersion: number;
  settings: string;
}

export interface AppConfigVersionRecord {
  id: string;
  appId: string;
  version: number;
  status: string;
  document: AppConfigDocument;
  comment: string;
  createdBy: string;
  createdAt: string;
  publishedAt: string | null;
}

export interface AppConfigDocument {
  strategies: Record<string, Strategy>;
  allowList: string[];
  entityTypeAllowList: string[];
  entityKeywordAllowList: Record<string, string[]>;
  nerBackends: string[];
  settings: AppSettings;
}

export interface CreateAppInput {
  appName: string;
  slug: string;
  description?: string;
  appType?: AppType;
  environment?: AppEnvironment;
  status?: AppStatus;
  tags?: string[];
  createdBy?: string;
  config?: Partial<AppConfigDocument>;
}

const APP_COLUMNS = `
  app_id AS appId, app_name AS appName, config,
  allow_list AS allowList, entity_type_allow_list AS entityTypeAllowList,
  entity_keyword_allow_list AS entityKeywordAllowList,
  ner_backends AS nerBackends, created_at AS createdAt, slug, description,
  app_type AS appType, environment, status, tags, created_by AS createdBy,
  updated_by AS updatedBy, updated_at AS updatedAt,
  config_version AS configVersion, settings`;

@Injectable()
export class AppsRepository {
  constructor(
    private readonly database: DatabaseService,
    private readonly tenant: TenantService = new TenantService(),
  ) {}

  findAll(query: ListApplicationsQueryDto = {}): AppResponse[] {
    const { where, params, order, limit, offset } = this.buildQuery(query);
    const rows = this.database.db
      .prepare(
        `SELECT ${APP_COLUMNS} FROM apps ${where} ${order} LIMIT @limit OFFSET @offset`,
      )
      .all({ ...params, limit, offset }) as AppRow[];
    return rows.map(toResponse);
  }

  countAll(query: ListApplicationsQueryDto = {}): number {
    const { where, params } = this.buildQuery(query);
    const row = this.database.db
      .prepare(`SELECT COUNT(*) AS count FROM apps ${where}`)
      .get(params) as { count: number };
    return row.count;
  }

  findById(appId: string): AppResponse | null {
    const row = this.database.db
      .prepare(
        `SELECT ${APP_COLUMNS} FROM apps WHERE app_id = ? AND project_id = ?`,
      )
      .get(appId, this.tenant.projectId) as AppRow | undefined;
    return row ? toResponse(row) : null;
  }

  count(): number {
    const row = this.database.db
      .prepare('SELECT COUNT(*) AS count FROM apps WHERE project_id = ?')
      .get(this.tenant.projectId) as { count: number };
    return row.count;
  }

  create(input: CreateAppInput): AppResponse;
  /** Legacy call shape kept for existing code and tests. */
  create(appName: string, config: Record<string, Strategy>): AppResponse;
  create(
    input: CreateAppInput | string,
    legacyConfig?: Record<string, Strategy>,
  ): AppResponse {
    const normalized: CreateAppInput =
      typeof input === 'string'
        ? {
            appName: input,
            slug: `${
              input
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-+|-+$/g, '') || 'app'
            }-${randomUUID().slice(0, 8)}`,
            status: 'active',
            config: { strategies: legacyConfig ?? {} },
          }
        : input;
    input = normalized;
    const now = new Date().toISOString();
    const document = this.documentFrom(input.config);
    this.database.db
      .prepare(
        `INSERT INTO apps (app_id, app_name, config, allow_list, entity_type_allow_list,
           entity_keyword_allow_list, ner_backends, created_at, project_id, slug,
           description, app_type, environment, status, tags, created_by, updated_by,
           updated_at, config_version, settings)
         VALUES (@appId, @appName, @config, @allowList, @entityTypeAllowList,
           @entityKeywordAllowList, @nerBackends, @createdAt, @projectId, @slug,
           @description, @appType, @environment, @status, @tags, @createdBy, @updatedBy,
           @updatedAt, @configVersion, @settings)`,
      )
      .run({
        appId: randomUUID(),
        appName: input.appName,
        config: JSON.stringify(document.strategies),
        allowList: JSON.stringify(document.allowList),
        entityTypeAllowList: JSON.stringify(document.entityTypeAllowList),
        entityKeywordAllowList: JSON.stringify(document.entityKeywordAllowList),
        nerBackends: JSON.stringify(document.nerBackends),
        createdAt: now,
        projectId: this.tenant.projectId,
        slug: input.slug,
        description: input.description ?? '',
        appType: input.appType ?? 'general',
        environment: input.environment ?? 'production',
        status: input.status ?? 'active',
        tags: JSON.stringify(input.tags ?? []),
        createdBy: input.createdBy ?? '',
        updatedBy: input.createdBy ?? '',
        updatedAt: now,
        configVersion: 1,
        settings: JSON.stringify(document.settings),
      });
    const created = this.database.db
      .prepare(
        'SELECT app_id AS appId FROM apps WHERE slug = ? AND project_id = ?',
      )
      .get(input.slug, this.tenant.projectId) as { appId: string };
    // Initial immutable snapshot: history is complete from version 1.
    this.database.db
      .prepare(
        `INSERT INTO app_config_versions
           (id, project_id, app_id, version, status, document, comment,
            created_by, created_at, published_at)
         VALUES (?, ?, ?, 1, 'published', ?, 'initial', ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        this.tenant.projectId,
        created.appId,
        JSON.stringify(document),
        input.createdBy ?? '',
        now,
        now,
      );
    return this.findById(created.appId) as AppResponse;
  }

  updateGeneral(
    appId: string,
    fields: {
      appName?: string;
      description?: string;
      tags?: string[];
      environment?: AppEnvironment;
      appType?: AppType;
    },
    actor: string,
  ): AppResponse | null {
    const app = this.findById(appId);
    if (!app) return null;
    this.database.db
      .prepare(
        `UPDATE apps SET app_name = @appName, description = @description,
           tags = @tags, environment = @environment, app_type = @appType,
           updated_by = @actor, updated_at = @updatedAt
         WHERE app_id = @appId AND project_id = @projectId`,
      )
      .run({
        appId,
        projectId: this.tenant.projectId,
        appName: fields.appName ?? app.appName,
        description: fields.description ?? app.description,
        tags: JSON.stringify(fields.tags ?? app.tags),
        environment: fields.environment ?? app.environment,
        appType: fields.appType ?? app.appType,
        actor,
        updatedAt: new Date().toISOString(),
      });
    return this.findById(appId);
  }

  setLifecycle(
    appId: string,
    status: AppStatus,
    actor: string,
  ): AppResponse | null {
    if (!this.findById(appId)) return null;
    this.database.db
      .prepare(
        `UPDATE apps SET status = ?, updated_by = ?, updated_at = ?
         WHERE app_id = ? AND project_id = ?`,
      )
      .run(
        status,
        actor,
        new Date().toISOString(),
        appId,
        this.tenant.projectId,
      );
    return this.findById(appId);
  }

  delete(appId: string): boolean {
    const result = this.database.db
      .prepare('DELETE FROM apps WHERE app_id = ? AND project_id = ?')
      .run(appId, this.tenant.projectId);
    return result.changes > 0;
  }

  /* ------------------------------------------------------------------ */
  /* Configuration versions                                             */
  /* ------------------------------------------------------------------ */

  listVersions(appId: string): AppConfigVersionRecord[] {
    const rows = this.database.db
      .prepare(
        `SELECT id, app_id AS appId, version, status, document, comment,
                created_by AS createdBy, created_at AS createdAt,
                published_at AS publishedAt
         FROM app_config_versions
         WHERE app_id = ? AND project_id = ?
         ORDER BY version DESC LIMIT 200`,
      )
      .all(appId, this.tenant.projectId) as Array<
      Omit<AppConfigVersionRecord, 'document'> & { document: string }
    >;
    return rows.map((row) => ({
      ...row,
      document: parseJson<AppConfigDocument>(
        row.document,
        {} as AppConfigDocument,
      ),
    }));
  }

  /**
   * Atomically publish a configuration snapshot.
   *
   * The `expectedVersion` check makes concurrent editors fail instead of
   * silently overwriting each other. Everything (history row, published
   * pointer, active app columns) happens in one immediate transaction.
   */
  publish(input: {
    appId: string;
    expectedVersion: number;
    document: AppConfigDocument;
    actor: string;
    comment?: string;
  }): { ok: true; app: AppResponse; version: number } | { ok: false } {
    const projectId = this.tenant.projectId;
    const run = this.database.db.transaction(() => {
      const current = this.findById(input.appId);
      if (!current || current.configVersion !== input.expectedVersion) {
        return { ok: false as const };
      }
      const version = input.expectedVersion + 1;
      const now = new Date().toISOString();
      this.database.db
        .prepare(
          `UPDATE app_config_versions SET status = 'superseded'
           WHERE app_id = ? AND status = 'published'`,
        )
        .run(input.appId);
      this.database.db
        .prepare(
          `DELETE FROM app_config_versions WHERE app_id = ? AND status = 'draft'`,
        )
        .run(input.appId);
      this.database.db
        .prepare(
          `INSERT INTO app_config_versions
             (id, project_id, app_id, version, status, document, comment,
              created_by, created_at, published_at)
           VALUES (?, ?, ?, ?, 'published', ?, ?, ?, ?, ?)`,
        )
        .run(
          randomUUID(),
          projectId,
          input.appId,
          version,
          JSON.stringify(input.document),
          input.comment ?? '',
          input.actor,
          now,
          now,
        );
      const updated = this.database.db
        .prepare(
          `UPDATE apps SET config = @config, allow_list = @allowList,
             entity_type_allow_list = @entityTypeAllowList,
             entity_keyword_allow_list = @entityKeywordAllowList,
             ner_backends = @nerBackends, settings = @settings,
             config_version = @version, updated_by = @actor, updated_at = @now
           WHERE app_id = @appId AND project_id = @projectId
             AND config_version = @expectedVersion`,
        )
        .run({
          appId: input.appId,
          projectId,
          config: JSON.stringify(input.document.strategies),
          allowList: JSON.stringify(input.document.allowList),
          entityTypeAllowList: JSON.stringify(
            input.document.entityTypeAllowList,
          ),
          entityKeywordAllowList: JSON.stringify(
            input.document.entityKeywordAllowList,
          ),
          nerBackends: JSON.stringify(input.document.nerBackends),
          settings: JSON.stringify(input.document.settings),
          version,
          actor: input.actor,
          now,
          expectedVersion: input.expectedVersion,
        });
      if (updated.changes !== 1) return { ok: false as const };
      return {
        ok: true as const,
        app: this.findById(input.appId) as AppResponse,
        version,
      };
    });
    return run.immediate();
  }

  /** One draft per application, always one version ahead of the active one. */
  saveDraft(input: {
    appId: string;
    version: number;
    document: AppConfigDocument;
    actor: string;
  }): AppConfigVersionRecord {
    const projectId = this.tenant.projectId;
    const now = new Date().toISOString();
    const id = randomUUID();
    const run = this.database.db.transaction(() => {
      this.database.db
        .prepare(
          `DELETE FROM app_config_versions WHERE app_id = ? AND status = 'draft'`,
        )
        .run(input.appId);
      this.database.db
        .prepare(
          `INSERT INTO app_config_versions
             (id, project_id, app_id, version, status, document, comment,
              created_by, created_at, published_at)
           VALUES (?, ?, ?, ?, 'draft', ?, '', ?, ?, NULL)`,
        )
        .run(
          id,
          projectId,
          input.appId,
          input.version,
          JSON.stringify(input.document),
          input.actor,
          now,
        );
    });
    run.immediate();
    return this.getVersionById(id) as AppConfigVersionRecord;
  }

  getDraft(appId: string): AppConfigVersionRecord | null {
    const row = this.database.db
      .prepare(
        `SELECT id, app_id AS appId, version, status, document, comment,
                created_by AS createdBy, created_at AS createdAt,
                published_at AS publishedAt
         FROM app_config_versions
         WHERE app_id = ? AND project_id = ? AND status = 'draft'
         ORDER BY version DESC LIMIT 1`,
      )
      .get(appId, this.tenant.projectId) as
      | (Omit<AppConfigVersionRecord, 'document'> & { document: string })
      | undefined;
    return row ? toVersionRecord(row) : null;
  }

  discardDraft(appId: string): boolean {
    return (
      this.database.db
        .prepare(
          `DELETE FROM app_config_versions WHERE app_id = ? AND project_id = ? AND status = 'draft'`,
        )
        .run(appId, this.tenant.projectId).changes > 0
    );
  }

  getVersionById(id: string): AppConfigVersionRecord | null {
    const row = this.database.db
      .prepare(
        `SELECT id, app_id AS appId, version, status, document, comment,
                created_by AS createdBy, created_at AS createdAt,
                published_at AS publishedAt
         FROM app_config_versions WHERE id = ? AND project_id = ?`,
      )
      .get(id, this.tenant.projectId) as
      | (Omit<AppConfigVersionRecord, 'document'> & { document: string })
      | undefined;
    return row ? toVersionRecord(row) : null;
  }

  /** Application-scoped usage aggregates. Missing metrics are explicit. */
  metrics(
    appId: string,
    sinceIso: string,
  ): {
    available: boolean;
    source: string;
    since: string;
    usageEvents: number;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
    byEndpoint: Array<{ endpoint: string; events: number; tokens: number }>;
    auditEvents: number;
    byAuditAction: Array<{ action: string; count: number }>;
    unavailable: string[];
  } {
    const projectId = this.tenant.projectId;
    const usage = this.database.db
      .prepare(
        `SELECT COUNT(*) AS events, COALESCE(SUM(input_tokens),0) AS inputTokens,
                COALESCE(SUM(output_tokens),0) AS outputTokens,
                COALESCE(SUM(cost_usd),0) AS costUsd
         FROM usage_events
         WHERE project_id = ? AND app_id = ? AND created_at >= ?`,
      )
      .get(projectId, appId, sinceIso) as {
      events: number;
      inputTokens: number;
      outputTokens: number;
      costUsd: number;
    };
    const byEndpoint = this.database.db
      .prepare(
        `SELECT endpoint, COUNT(*) AS events,
                COALESCE(SUM(input_tokens + output_tokens),0) AS tokens
         FROM usage_events
         WHERE project_id = ? AND app_id = ? AND created_at >= ?
         GROUP BY endpoint ORDER BY events DESC`,
      )
      .all(projectId, appId, sinceIso) as Array<{
      endpoint: string;
      events: number;
      tokens: number;
    }>;
    const audit = this.database.db
      .prepare(
        `SELECT COUNT(*) AS events FROM audit_log
         WHERE project_id = ? AND app_id = ? AND timestamp >= ?`,
      )
      .get(projectId, appId, sinceIso) as { events: number };
    const byAuditAction = this.database.db
      .prepare(
        `SELECT action, COUNT(*) AS count FROM audit_log
         WHERE project_id = ? AND app_id = ? AND timestamp >= ?
         GROUP BY action ORDER BY count DESC`,
      )
      .all(projectId, appId, sinceIso) as Array<{
      action: string;
      count: number;
    }>;
    return {
      available: true,
      source: 'usage_events + audit_log',
      since: sinceIso,
      usageEvents: usage.events,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      costUsd: usage.costUsd,
      byEndpoint,
      auditEvents: audit.events,
      byAuditAction,
      // No per-request latency or entity distribution is persisted, and no
      // blocked-request counter exists yet. Report them as unavailable
      // instead of inventing numbers.
      unavailable: [
        'requestsOverTime',
        'blockedRequests',
        'detectionFailures',
        'entityDistribution',
        'privacyActionDistribution',
        'detectorUsage',
        'modelUsage',
        'gatewayLatency',
        'detectionLatency',
      ],
    };
  }

  private buildQuery(query: ListApplicationsQueryDto): {
    where: string;
    params: Record<string, unknown>;
    order: string;
    limit: number;
    offset: number;
  } {
    const clauses: string[] = ['project_id = @projectId'];
    const params: Record<string, unknown> = {
      projectId: this.tenant.projectId,
    };
    if (query.search) {
      clauses.push(
        '(LOWER(app_name) LIKE @search OR LOWER(slug) LIKE @search OR LOWER(app_id) LIKE @search OR LOWER(description) LIKE @search)',
      );
      params.search = `%${query.search.toLowerCase()}%`;
    }
    if (query.status) {
      clauses.push('status = @status');
      params.status = query.status;
    }
    if (query.environment) {
      clauses.push('environment = @environment');
      params.environment = query.environment;
    }
    if (query.appType) {
      clauses.push('app_type = @appType');
      params.appType = query.appType;
    }
    const sortColumns: Record<string, string> = {
      name: 'app_name',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      status: 'status',
      environment: 'environment',
    };
    const sort = sortColumns[query.sort ?? 'createdAt'] ?? 'created_at';
    const order = query.order === 'asc' ? 'ASC' : 'DESC';
    const pageSize = Math.min(Math.max(query.pageSize ?? 20, 1), 100);
    const page = Math.max(query.page ?? 1, 1);
    return {
      where: `WHERE ${clauses.join(' AND ')}`,
      params,
      order: `ORDER BY ${sort} ${order}`,
      limit: pageSize,
      offset: (page - 1) * pageSize,
    };
  }

  private documentFrom(
    config: Partial<AppConfigDocument> | undefined,
  ): AppConfigDocument {
    return {
      strategies: config?.strategies ?? { ...DEFAULT_STRATEGIES },
      allowList: config?.allowList ?? [],
      entityTypeAllowList: config?.entityTypeAllowList ?? [],
      entityKeywordAllowList: config?.entityKeywordAllowList ?? {},
      nerBackends: config?.nerBackends ?? [],
      settings: { ...DEFAULT_APP_SETTINGS, ...(config?.settings ?? {}) },
    };
  }
}

function toResponse(row: AppRow): AppResponse {
  const settings = parseJson<Partial<AppSettings>>(row.settings, {});
  return {
    appId: row.appId,
    appName: row.appName,
    config: parseJson<Record<string, Strategy>>(row.config, {}),
    allowList: parseJson<string[]>(row.allowList, []),
    entityTypeAllowList: parseJson<string[]>(row.entityTypeAllowList, []),
    entityKeywordAllowList: parseJson<Record<string, string[]>>(
      row.entityKeywordAllowList,
      {},
    ),
    nerBackends: parseJson<string[]>(row.nerBackends, []),
    createdAt: row.createdAt,
    slug: row.slug ?? row.appId,
    description: row.description,
    appType: row.appType as AppType,
    environment: row.environment as AppEnvironment,
    status: row.status as AppStatus,
    tags: parseJson<string[]>(row.tags, []),
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt ?? row.createdAt,
    configVersion: row.configVersion,
    settings: { ...DEFAULT_APP_SETTINGS, ...settings },
  };
}

function toVersionRecord(
  row: Omit<AppConfigVersionRecord, 'document'> & { document: string },
): AppConfigVersionRecord {
  return {
    ...row,
    document: parseJson<AppConfigDocument>(
      row.document,
      {} as AppConfigDocument,
    ),
  };
}

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export { DEFAULT_STRATEGIES };
