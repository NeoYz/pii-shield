import { Injectable, NotFoundException } from '@nestjs/common';
import { AppsRepository } from './apps.repository';
import {
  AppResponse,
  EntityKeywordAllowListDto,
  RegisterAppDto,
  UpdateAppConfigDto,
} from './apps.dto';
import { AuditService } from '../audit/audit.service';
import { DEFAULT_STRATEGIES } from '../pii/engine/operators';
import { TelemetryService } from '../telemetry/telemetry.service';

@Injectable()
export class AppsService {
  constructor(
    private readonly repository: AppsRepository,
    private readonly audit: AuditService,
    telemetry: TelemetryService,
  ) {
    telemetry.setAppCountProvider(() => this.repository.count());
  }

  list(): AppResponse[] {
    return this.repository.findAll();
  }

  get(appId: string): AppResponse {
    const app = this.repository.findById(appId);
    if (!app) throw new NotFoundException(`Application '${appId}' not found.`);
    return app;
  }

  /** App data for the anonymize hot path: null instead of throwing. */
  find(appId: string): AppResponse | null {
    return this.repository.findById(appId);
  }

  register(dto: RegisterAppDto, actor: string): AppResponse {
    const app = this.repository.create(dto.appName, { ...DEFAULT_STRATEGIES });
    this.audit.record(
      'APP_REGISTERED',
      app.appId,
      app.appName,
      { config: app.config },
      actor,
    );
    return app;
  }

  updateConfig(
    appId: string,
    dto: UpdateAppConfigDto,
    actor: string,
  ): AppResponse {
    const app = this.repository.updateConfig(
      appId,
      dto.entityType,
      dto.strategy,
    );
    if (!app) throw new NotFoundException(`Application '${appId}' not found.`);
    this.audit.record(
      'CONFIG_UPDATED',
      appId,
      app.appName,
      { entityType: dto.entityType, strategy: dto.strategy },
      actor,
    );
    return app;
  }

  setAllowList(appId: string, allowList: string[], actor: string): AppResponse {
    const app = this.repository.setAllowList(appId, allowList);
    if (!app) throw new NotFoundException(`Application '${appId}' not found.`);
    this.audit.record(
      'ALLOW_LIST_UPDATED',
      appId,
      app.appName,
      { allowList },
      actor,
    );
    return app;
  }

  setEntityTypeAllowList(
    appId: string,
    list: string[],
    actor: string,
  ): AppResponse {
    const app = this.repository.setEntityTypeAllowList(appId, list);
    if (!app) throw new NotFoundException(`Application '${appId}' not found.`);
    this.audit.record(
      'ENTITY_TYPE_ALLOW_LIST_UPDATED',
      appId,
      app.appName,
      { list },
      actor,
    );
    return app;
  }

  setEntityKeywordAllowList(
    appId: string,
    dto: EntityKeywordAllowListDto,
    actor: string,
  ): AppResponse {
    const app = this.repository.setEntityKeywordAllowList(
      appId,
      dto.entityKeywordAllowList,
    );
    if (!app) throw new NotFoundException(`Application '${appId}' not found.`);
    this.audit.record(
      'ENTITY_KEYWORD_ALLOW_LIST_UPDATED',
      appId,
      app.appName,
      { entityKeywordAllowList: dto.entityKeywordAllowList },
      actor,
    );
    return app;
  }

  setNerBackends(
    appId: string,
    backends: string[],
    actor: string,
  ): AppResponse {
    const app = this.repository.setNerBackends(appId, backends);
    if (!app) throw new NotFoundException(`Application '${appId}' not found.`);
    this.audit.record(
      'NER_BACKENDS_UPDATED',
      appId,
      app.appName,
      { nerBackends: backends },
      actor,
    );
    return app;
  }

  getAllowList(appId: string) {
    const app = this.get(appId);
    return { appId, allowList: app.allowList };
  }

  getEntityTypeAllowList(appId: string) {
    const app = this.get(appId);
    return { appId, entityTypeAllowList: app.entityTypeAllowList };
  }

  getEntityKeywordAllowList(appId: string) {
    const app = this.get(appId);
    return { appId, entityKeywordAllowList: app.entityKeywordAllowList };
  }

  remove(appId: string, actor: string): void {
    const app = this.repository.findById(appId);
    if (!this.repository.delete(appId)) {
      throw new NotFoundException(`Application '${appId}' not found.`);
    }
    this.audit.record('APP_DELETED', appId, app?.appName ?? '', '', actor);
  }
}
