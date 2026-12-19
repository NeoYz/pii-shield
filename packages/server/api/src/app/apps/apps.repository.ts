import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service';
import { TenantService } from '../projects/tenant.service';
import { AppResponse } from './apps.dto';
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
}

@Injectable()
export class AppsRepository {
  constructor(
    private readonly database: DatabaseService,
    private readonly tenant: TenantService = new TenantService(),
  ) {}

  findAll(): AppResponse[] {
    const rows = this.database.db
      .prepare(
        `SELECT app_id AS appId, app_name AS appName, config,
                allow_list AS allowList, entity_type_allow_list AS entityTypeAllowList,
                entity_keyword_allow_list AS entityKeywordAllowList,
                ner_backends AS nerBackends, created_at AS createdAt
         FROM apps WHERE project_id = ? ORDER BY created_at ASC`,
      )
      .all(this.tenant.projectId) as AppRow[];
    return rows.map(toResponse);
  }

  findById(appId: string): AppResponse | null {
    const row = this.database.db
      .prepare(
        `SELECT app_id AS appId, app_name AS appName, config,
                allow_list AS allowList, entity_type_allow_list AS entityTypeAllowList,
                entity_keyword_allow_list AS entityKeywordAllowList,
                ner_backends AS nerBackends, created_at AS createdAt
         FROM apps WHERE app_id = ? AND project_id = ?`,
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

  create(appName: string, config: Record<string, Strategy>): AppResponse {
    const app = {
      appId: randomUUID(),
      appName,
      config,
      allowList: [] as string[],
      entityTypeAllowList: [] as string[],
      entityKeywordAllowList: {} as Record<string, string[]>,
      nerBackends: [] as string[],
      createdAt: new Date().toISOString(),
    };
    this.database.db
      .prepare(
        `INSERT INTO apps (app_id, app_name, config, allow_list, entity_type_allow_list,
                           entity_keyword_allow_list, ner_backends, created_at, project_id)
         VALUES (@appId, @appName, @config, @allowList, @entityTypeAllowList,
                 @entityKeywordAllowList, @nerBackends, @createdAt, @projectId)`,
      )
      .run({
        appId: app.appId,
        appName: app.appName,
        config: JSON.stringify(app.config),
        allowList: JSON.stringify(app.allowList),
        entityTypeAllowList: JSON.stringify(app.entityTypeAllowList),
        entityKeywordAllowList: JSON.stringify(app.entityKeywordAllowList),
        nerBackends: JSON.stringify(app.nerBackends),
        createdAt: app.createdAt,
        projectId: this.tenant.projectId,
      });
    return app;
  }

  updateConfig(
    appId: string,
    entityType: string,
    strategy: Strategy,
  ): AppResponse | null {
    const app = this.findById(appId);
    if (!app) return null;
    const config = { ...app.config, [entityType]: strategy };
    this.database.db
      .prepare('UPDATE apps SET config = ? WHERE app_id = ? AND project_id = ?')
      .run(JSON.stringify(config), appId, this.tenant.projectId);
    return this.findById(appId);
  }

  setAllowList(appId: string, allowList: string[]): AppResponse | null {
    return this.setJsonColumn(appId, 'allow_list', allowList);
  }

  setEntityTypeAllowList(appId: string, list: string[]): AppResponse | null {
    return this.setJsonColumn(appId, 'entity_type_allow_list', list);
  }

  setEntityKeywordAllowList(
    appId: string,
    list: Record<string, string[]>,
  ): AppResponse | null {
    return this.setJsonColumn(appId, 'entity_keyword_allow_list', list);
  }

  setNerBackends(appId: string, backends: string[]): AppResponse | null {
    return this.setJsonColumn(appId, 'ner_backends', backends);
  }

  delete(appId: string): boolean {
    const result = this.database.db
      .prepare('DELETE FROM apps WHERE app_id = ? AND project_id = ?')
      .run(appId, this.tenant.projectId);
    return result.changes > 0;
  }

  private setJsonColumn(
    appId: string,
    column:
      | 'allow_list'
      | 'entity_type_allow_list'
      | 'entity_keyword_allow_list'
      | 'ner_backends',
    value: unknown,
  ): AppResponse | null {
    if (!this.findById(appId)) return null;
    this.database.db
      .prepare(
        `UPDATE apps SET ${column} = ? WHERE app_id = ? AND project_id = ?`,
      )
      .run(JSON.stringify(value), appId, this.tenant.projectId);
    return this.findById(appId);
  }
}

function toResponse(row: AppRow): AppResponse {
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
