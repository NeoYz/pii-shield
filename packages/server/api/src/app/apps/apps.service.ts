import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AppsRepository, AppConfigDocument } from './apps.repository';
import {
  AppConfigDocumentDto,
  AppResponse,
  AppSettings,
  AppStatus,
  AuditQueryDto,
  CloneApplicationDto,
  CreateAppCredentialDto,
  CreateApplicationDto,
  LIFECYCLE_ACTIONS,
  LifecycleAction,
  ListApplicationsQueryDto,
  PublishConfigurationDto,
  RegisterAppDto,
  UpdateAppConfigDto,
  UpdateApplicationDto,
  ValidateConfigurationDto,
} from './apps.dto';
import { AuditService } from '../audit/audit.service';
import { DEFAULT_STRATEGIES, STRATEGIES } from '@pii-shield/core';
import { TelemetryService } from '../telemetry/telemetry.service';
import { NerCoordinator } from '../pii/recognizers/ner-coordinator';
import { ApiKeysService } from '../auth/api-keys.service';
import { ApiKeyRecord } from '../auth/api-keys.repository';
import {
  APPLICATION_TEMPLATES,
  ApplicationTemplate,
  findTemplate,
} from './application-templates';

const TRANSITIONS: Record<AppStatus, LifecycleAction[]> = {
  draft: ['activate', 'archive'],
  active: ['disable', 'archive'],
  disabled: ['enable', 'archive'],
  archived: [],
};

const ACTION_TARGET: Record<LifecycleAction, AppStatus> = {
  activate: 'active',
  disable: 'disabled',
  enable: 'active',
  archive: 'archived',
};

class ServiceUnavailableError extends ServiceUnavailableException {}

export interface ValidationIssue {
  field: string;
  message: string;
}

export interface ConfigurationValidation {
  valid: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  effective: AppConfigDocument;
}

export interface DetectorStatus {
  id: string;
  configured: boolean;
  available: boolean;
  /** Only `ready` counts as verified; configured is not the same as healthy. */
  verified: boolean;
  state: string;
}

@Injectable()
export class AppsService {
  constructor(
    private readonly repository: AppsRepository,
    private readonly audit: AuditService,
    telemetry: TelemetryService,
    @Optional() private readonly ner?: NerCoordinator,
    @Optional() private readonly apiKeys?: ApiKeysService,
  ) {
    telemetry.setAppCountProvider(() => this.repository.count());
  }

  list(query: ListApplicationsQueryDto = {}) {
    const pageSize = Math.min(Math.max(query.pageSize ?? 20, 1), 100);
    const page = Math.max(query.page ?? 1, 1);
    return {
      items: this.repository.findAll(query),
      total: this.repository.countAll(query),
      page,
      pageSize,
    };
  }

  templates(): ApplicationTemplate[] {
    return APPLICATION_TEMPLATES;
  }

  get(appId: string): AppResponse {
    const app = this.repository.findById(appId);
    if (!app) throw new NotFoundException(`Application '${appId}' not found.`);
    return app;
  }

  /**
   * Hot-path lookup with lifecycle enforcement. Draft, disabled and archived
   * applications never process traffic, regardless of what the UI shows.
   */
  find(appId: string): AppResponse | null {
    const app = this.repository.findById(appId);
    if (!app) return null;
    if (app.status !== 'active') {
      throw new ForbiddenException(
        `Application '${app.appId}' is ${app.status} and cannot process requests.`,
      );
    }
    return app;
  }

  /** Management lookup: any lifecycle state. */
  findAny(appId: string): AppResponse | null {
    return this.repository.findById(appId);
  }

  /** Legacy creation: an application is immediately usable. */
  register(dto: RegisterAppDto, actor: string): AppResponse {
    return this.createInternal({ appName: dto.appName }, actor, 'active');
  }

  create(dto: CreateApplicationDto, actor: string): AppResponse {
    const app = this.createInternal(dto, actor, 'draft');
    if (!dto.activate) return app;
    try {
      return this.setLifecycle(app.appId, 'activate', actor);
    } catch (cause) {
      // Never leave a half-created application behind when activation fails.
      this.repository.delete(app.appId);
      throw cause;
    }
  }

  private createInternal(
    dto: CreateApplicationDto,
    actor: string,
    status: AppStatus,
  ): AppResponse {
    const slug = dto.slug ?? this.uniqueSlug(dto.appName);
    const template = dto.templateId ? findTemplate(dto.templateId) : undefined;
    if (dto.templateId && !template) {
      throw new BadRequestException(
        `Unknown application template '${dto.templateId}'.`,
      );
    }
    const base: Partial<AppConfigDocument> = {
      strategies: template
        ? { ...template.strategies }
        : { ...DEFAULT_STRATEGIES },
      settings: {
        languages: [],
        allowedModels: [],
        streamingEnabled: true,
        structuredOutputs: true,
        toolCalling: true,
        restoreEnabled: true,
        loggingEnabled: true,
        ...(template
          ? {
              restoreEnabled: template.restorationRestrictions.restoreEnabled,
              retentionSeconds: template.retentionSeconds,
            }
          : {}),
        ...(dto.config?.settings ?? {}),
      },
      nerBackends: template?.detectorRequirements.nerBackends ?? [],
      ...(dto.config?.strategies ? { strategies: dto.config.strategies } : {}),
      ...(dto.config?.allowList ? { allowList: dto.config.allowList } : {}),
      ...(dto.config?.entityTypeAllowList
        ? { entityTypeAllowList: dto.config.entityTypeAllowList }
        : {}),
      ...(dto.config?.entityKeywordAllowList
        ? { entityKeywordAllowList: dto.config.entityKeywordAllowList }
        : {}),
      ...(dto.config?.nerBackends
        ? { nerBackends: dto.config.nerBackends }
        : {}),
    };
    let app: AppResponse;
    try {
      app = this.repository.create({
        appName: dto.appName,
        slug,
        description: dto.description,
        appType: dto.appType ?? template?.appType,
        environment: dto.environment,
        status,
        tags: dto.tags,
        createdBy: actor,
        config: base,
      });
    } catch (cause) {
      if (String((cause as Error).message).includes('UNIQUE')) {
        throw new ConflictException(
          `Application slug '${slug}' already exists.`,
        );
      }
      throw cause;
    }
    this.audit.record(
      'APP_REGISTERED',
      app.appId,
      app.appName,
      {
        slug: app.slug,
        environment: app.environment,
        appType: app.appType,
        templateId: template?.id ?? null,
        templateVersion: template?.version ?? null,
        status: app.status,
      },
      actor,
    );
    return app;
  }

  update(appId: string, dto: UpdateApplicationDto, actor: string): AppResponse {
    const app = this.repository.updateGeneral(appId, dto, actor);
    if (!app) throw new NotFoundException(`Application '${appId}' not found.`);
    this.audit.record(
      'APP_UPDATED',
      appId,
      app.appName,
      {
        fields: Object.keys(dto),
        environment: app.environment,
        appType: app.appType,
      },
      actor,
    );
    return app;
  }

  setLifecycle(
    appId: string,
    action: LifecycleAction,
    actor: string,
  ): AppResponse {
    if (!LIFECYCLE_ACTIONS.includes(action)) {
      throw new BadRequestException(`Unknown lifecycle action '${action}'.`);
    }
    const app = this.get(appId);
    if (!TRANSITIONS[app.status].includes(action)) {
      throw new ConflictException(
        `Cannot ${action} application in status '${app.status}'.`,
      );
    }
    if (action === 'activate' || action === 'enable') {
      const validation = this.validateConfiguration(appId, {});
      if (!validation.valid) {
        throw new BadRequestException({
          message: 'Application configuration is not valid for activation.',
          errors: validation.errors,
        });
      }
    }
    const target = ACTION_TARGET[action];
    const updated = this.repository.setLifecycle(appId, target, actor);
    if (!updated)
      throw new NotFoundException(`Application '${appId}' not found.`);
    this.audit.record(
      'APP_LIFECYCLE_CHANGED',
      appId,
      updated.appName,
      { from: app.status, to: target, action },
      actor,
    );
    return updated;
  }

  clone(appId: string, dto: CloneApplicationDto, actor: string): AppResponse {
    const source = this.get(appId);
    const slug = dto.slug ?? this.uniqueSlug(dto.appName);
    let app: AppResponse;
    try {
      app = this.repository.create({
        appName: dto.appName,
        slug,
        description: source.description,
        appType: source.appType,
        environment: source.environment,
        // A clone is never active before review; credentials/history are not copied.
        status: 'draft',
        tags: [...source.tags],
        createdBy: actor,
        config: {
          strategies: { ...source.config },
          allowList: [...source.allowList],
          entityTypeAllowList: [...source.entityTypeAllowList],
          entityKeywordAllowList: { ...source.entityKeywordAllowList },
          nerBackends: [...source.nerBackends],
          settings: { ...source.settings },
        },
      });
    } catch (cause) {
      if (String((cause as Error).message).includes('UNIQUE')) {
        throw new ConflictException(
          `Application slug '${slug}' already exists.`,
        );
      }
      throw cause;
    }
    this.audit.record(
      'APP_CLONED',
      app.appId,
      app.appName,
      { sourceAppId: source.appId, sourceVersion: source.configVersion },
      actor,
    );
    return app;
  }

  remove(appId: string, actor: string): void {
    const app = this.get(appId);
    if (app.status === 'active') {
      throw new ConflictException(
        'Disable or archive the application before deleting it.',
      );
    }
    // Credentials bound to the application are revoked, not left usable.
    for (const key of this.listCredentials(appId)) {
      if (!key.revokedAt) this.credentialsService.revoke(key.id);
    }
    if (!this.repository.delete(appId)) {
      throw new NotFoundException(`Application '${appId}' not found.`);
    }
    // Sessions, conversations and usage/audit records follow the platform
    // retention rules; deletion does not cascade into them here.
    this.audit.record(
      'APP_DELETED',
      appId,
      app.appName,
      { slug: app.slug, status: app.status },
      actor,
    );
  }

  /* ------------------------------------------------------------------ */
  /* Configuration                                                      */
  /* ------------------------------------------------------------------ */

  updateConfig(
    appId: string,
    dto: UpdateAppConfigDto,
    actor: string,
  ): AppResponse {
    const app = this.repository.updateConfig(
      appId,
      dto.entityType,
      dto.strategy,
      actor,
    );
    if (!app) throw new NotFoundException(`Application '${appId}' not found.`);
    this.audit.record(
      'CONFIG_UPDATED',
      appId,
      app.appName,
      {
        entityType: dto.entityType,
        strategy: dto.strategy,
        configVersion: app.configVersion,
      },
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
      { allowList, configVersion: app.configVersion },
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
      { list, configVersion: app.configVersion },
      actor,
    );
    return app;
  }

  setEntityKeywordAllowList(
    appId: string,
    list: Record<string, string[]>,
    actor: string,
  ): AppResponse {
    const app = this.repository.setEntityKeywordAllowList(appId, list);
    if (!app) throw new NotFoundException(`Application '${appId}' not found.`);
    this.audit.record(
      'ENTITY_KEYWORD_ALLOW_LIST_UPDATED',
      appId,
      app.appName,
      { entityKeywordAllowList: list, configVersion: app.configVersion },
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
      { nerBackends: backends, configVersion: app.configVersion },
      actor,
    );
    return app;
  }

  updateSettings(
    appId: string,
    settings: Partial<AppSettings>,
    actor: string,
  ): AppResponse {
    const app = this.repository.setSettings(appId, settings, actor);
    if (!app) throw new NotFoundException(`Application '${appId}' not found.`);
    this.audit.record(
      'APP_SETTINGS_UPDATED',
      appId,
      app.appName,
      { fields: Object.keys(settings), configVersion: app.configVersion },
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

  document(app: AppResponse): AppConfigDocument {
    return {
      strategies: app.config,
      allowList: app.allowList,
      entityTypeAllowList: app.entityTypeAllowList,
      entityKeywordAllowList: app.entityKeywordAllowList,
      nerBackends: app.nerBackends,
      settings: app.settings,
    };
  }

  validateConfiguration(
    appId: string,
    candidate: ValidateConfigurationDto,
  ): ConfigurationValidation {
    const app = this.get(appId);
    const document: AppConfigDocument = {
      ...this.document(app),
      ...(candidate.config?.strategies
        ? { strategies: candidate.config.strategies }
        : {}),
      ...(candidate.config?.allowList
        ? { allowList: candidate.config.allowList }
        : {}),
      ...(candidate.config?.entityTypeAllowList
        ? { entityTypeAllowList: candidate.config.entityTypeAllowList }
        : {}),
      ...(candidate.config?.entityKeywordAllowList
        ? { entityKeywordAllowList: candidate.config.entityKeywordAllowList }
        : {}),
      ...(candidate.config?.nerBackends
        ? { nerBackends: candidate.config.nerBackends }
        : {}),
      ...(candidate.config?.settings
        ? { settings: { ...app.settings, ...candidate.config.settings } }
        : {}),
    };
    const errors: ValidationIssue[] = [];
    const warnings: ValidationIssue[] = [];

    for (const [entity, strategy] of Object.entries(document.strategies)) {
      if (!STRATEGIES.includes(strategy)) {
        errors.push({
          field: `strategies.${entity}`,
          message: `Unsupported strategy '${strategy}'.`,
        });
      }
    }
    const knownBackends = new Set(this.backendIds());
    for (const backend of document.nerBackends) {
      if (!knownBackends.has(backend)) {
        errors.push({
          field: 'nerBackends',
          message: `Unknown NER backend '${backend}'.`,
        });
      }
    }
    const settings = document.settings;
    if (
      settings.defaultModel &&
      settings.allowedModels.length &&
      !settings.allowedModels.includes(settings.defaultModel)
    ) {
      errors.push({
        field: 'settings.defaultModel',
        message: 'Default model must be part of allowedModels.',
      });
    }
    if (settings.allowedModels.length) {
      warnings.push({
        field: 'settings.allowedModels',
        message:
          'Model availability is validated at runtime by the provider registry.',
      });
    }
    if (
      settings.languages.some(
        (language) => !/^[a-z]{2}(-[A-Za-z]{2,})?$/.test(language),
      )
    ) {
      warnings.push({
        field: 'settings.languages',
        message: 'Use BCP-47 language tags (e.g. en, fa, ar).',
      });
    }
    if (!settings.restoreEnabled) {
      warnings.push({
        field: 'settings.restoreEnabled',
        message:
          'Restoration is disabled: /deanonymize and tool-argument restoration will be refused.',
      });
    }
    for (const backend of this.detectorStatus(app).filter(
      (detector) => detector.configured && !detector.available,
    )) {
      warnings.push({
        field: 'nerBackends',
        message: `Backend '${backend.id}' is configured but ${backend.state}.`,
      });
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
      effective: document,
    };
  }

  publishConfiguration(
    appId: string,
    dto: PublishConfigurationDto,
    actor: string,
  ): AppResponse {
    const validation = this.validateConfiguration(appId, {
      config: dto.config,
    });
    if (!validation.valid) {
      throw new BadRequestException({
        message: 'Configuration is invalid.',
        errors: validation.errors,
      });
    }
    const result = this.repository.publish({
      appId,
      expectedVersion: dto.expectedVersion,
      document: validation.effective,
      actor,
      comment: dto.comment,
    });
    if (!result.ok) {
      throw new ConflictException(
        'The application configuration changed since it was loaded; reload and retry.',
      );
    }
    this.audit.record(
      'APP_CONFIG_PUBLISHED',
      appId,
      result.app.appName,
      {
        version: result.version,
        previousVersion: dto.expectedVersion,
        comment: dto.comment ?? '',
        nerBackends: result.app.nerBackends,
        entities: Object.keys(result.app.config).length,
      },
      actor,
    );
    return result.app;
  }

  listVersions(appId: string) {
    this.get(appId);
    return this.repository.listVersions(appId);
  }

  rollback(appId: string, version: number, actor: string): AppResponse {
    const target = this.repository
      .listVersions(appId)
      .find((entry) => entry.version === version);
    if (!target) {
      throw new NotFoundException(
        `Configuration version ${version} not found for '${appId}'.`,
      );
    }
    const app = this.get(appId);
    // Revalidate against current platform/project restrictions before rollback.
    const validation = this.validateConfiguration(appId, {
      config: {
        strategies: target.document.strategies,
        allowList: target.document.allowList,
        entityTypeAllowList: target.document.entityTypeAllowList,
        entityKeywordAllowList: target.document.entityKeywordAllowList,
        nerBackends: target.document.nerBackends,
        settings: target.document.settings,
      },
    });
    if (!validation.valid) {
      throw new BadRequestException({
        message: 'Previous configuration is no longer valid.',
        errors: validation.errors,
      });
    }
    const published = this.repository.publish({
      appId,
      expectedVersion: app.configVersion,
      document: validation.effective,
      actor,
      comment: `rollback to version ${version}`,
    });
    if (!published.ok) {
      throw new ConflictException(
        'The application configuration changed during rollback; retry.',
      );
    }
    this.audit.record(
      'APP_CONFIG_ROLLED_BACK',
      appId,
      published.app.appName,
      { fromVersion: version, newVersion: published.version },
      actor,
    );
    return published.app;
  }

  effectiveConfiguration(appId: string) {
    const app = this.get(appId);
    const detectors = this.detectorStatus(app);
    const readiness = detectors.some(
      (detector) => detector.configured && !detector.available,
    )
      ? 'degraded'
      : detectors.some((detector) => detector.verified)
        ? 'ready'
        : detectors.some((detector) => detector.configured)
          ? 'unverified'
          : 'unavailable';
    return {
      appId: app.appId,
      appName: app.appName,
      slug: app.slug,
      environment: app.environment,
      status: app.status,
      configurationVersion: app.configVersion,
      configuration: this.document(app),
      detectors,
      detectorReadiness: readiness,
      policy: {
        applicationScope: `application:${app.appId}`,
        applicationPolicy: `/policies/application/${app.appId}`,
        effectivePolicy: `/policies/effective/${app.appId}`,
        note: 'Merged platform -> project -> application by PolicyService; the application layer can only narrow.',
      },
      models: {
        allowedModels: app.settings.allowedModels,
        defaultModel: app.settings.defaultModel ?? null,
        catalog: '/v1/models',
        note: 'Model access is enforced at runtime by the gateway provider registry.',
      },
      settings: app.settings,
    };
  }

  detectorStatus(app: AppResponse): DetectorStatus[] {
    const readiness = this.backendReadiness();
    const selected = app.nerBackends.length
      ? readiness.filter((backend) => app.nerBackends.includes(backend.id))
      : readiness.filter((backend) => backend.enabled);
    return selected.map((backend) => ({
      id: backend.id,
      configured: true,
      available: backend.status === 'ready',
      verified: backend.status === 'ready',
      state: backend.status,
    }));
  }

  /**
   * Runtime request guard for application settings. Called on every data-plane
   * path (REST, proxy, OpenAI gateway, streaming) so the UI can never expose a
   * setting that is not enforced.
   */
  assertRequestAllowed(
    app: AppResponse | null,
    request: {
      model?: string;
      stream?: boolean;
      maxTokens?: number;
      restoration?: boolean;
    },
  ): void {
    if (!app) return;
    const settings = app.settings;
    if (
      request.model &&
      settings.allowedModels.length &&
      !settings.allowedModels.includes(request.model)
    ) {
      throw new ForbiddenException(
        `Model '${request.model}' is not allowed for this application.`,
      );
    }
    if (request.stream && !settings.streamingEnabled) {
      throw new ForbiddenException(
        'Streaming is disabled for this application.',
      );
    }
    if (request.restoration && !settings.restoreEnabled) {
      throw new ForbiddenException(
        'Restoration is disabled for this application.',
      );
    }
    if (
      request.maxTokens !== undefined &&
      settings.maxOutputTokens !== undefined &&
      request.maxTokens > settings.maxOutputTokens
    ) {
      throw new BadRequestException(
        `Requested max tokens ${request.maxTokens} exceed the application limit ${settings.maxOutputTokens}.`,
      );
    }
  }

  /** Application output-token cap (or undefined when unlimited). */
  outputTokenCap(app: AppResponse | null): number | undefined {
    return app?.settings.maxOutputTokens;
  }

  /** Application request timeout override, bounded by the platform value. */
  requestTimeout(app: AppResponse | null, platformMs: number): number {
    const requested = app?.settings.requestTimeoutMs;
    if (!requested) return platformMs;
    return Math.min(requested, platformMs);
  }

  /* ------------------------------------------------------------------ */
  /* Credentials                                                        */
  /* ------------------------------------------------------------------ */

  listCredentials(appId: string): ApiKeyRecord[] {
    this.get(appId);
    return this.credentialsService.listForApp(appId);
  }

  createCredential(
    appId: string,
    dto: CreateAppCredentialDto,
    actor: string,
  ): { key: string; record: ApiKeyRecord } {
    const app = this.get(appId);
    const result = this.credentialsService.create({
      name: dto.name,
      role: dto.role ?? 'user',
      appId,
      expiresAt:
        dto.expiresInDays !== undefined
          ? Math.floor(Date.now() / 1000) + dto.expiresInDays * 86_400
          : null,
      scopes: dto.scopes,
    });
    this.audit.record(
      'APP_CREDENTIAL_CREATED',
      appId,
      app.appName,
      {
        keyId: result.record.id,
        name: result.record.name,
        scopes: result.record.scopes,
        expiresAt: result.record.expiresAt,
      },
      actor,
    );
    // The secret is returned once; list endpoints never include it.
    return result;
  }

  revokeCredential(appId: string, keyId: string, actor: string): void {
    const app = this.get(appId);
    const record = this.credentialsService.findById(keyId);
    if (!record || record.appId !== appId) {
      throw new NotFoundException(
        `Credential '${keyId}' not found for application '${appId}'.`,
      );
    }
    this.credentialsService.revoke(keyId);
    this.audit.record(
      'APP_CREDENTIAL_REVOKED',
      appId,
      app.appName,
      { keyId, name: record.name },
      actor,
    );
  }

  rotateCredential(
    appId: string,
    keyId: string,
    graceSeconds: number,
    actor: string,
  ): { key: string; record: ApiKeyRecord; previousExpiresAt: number } {
    const app = this.get(appId);
    const previous = this.credentialsService.findById(keyId);
    if (!previous || previous.appId !== appId) {
      throw new NotFoundException(
        `Credential '${keyId}' not found for application '${appId}'.`,
      );
    }
    const rotated = this.credentialsService.rotate(keyId, graceSeconds);
    if (!rotated) {
      throw new ConflictException('Credential could not be rotated.');
    }
    this.audit.record(
      'APP_CREDENTIAL_ROTATED',
      appId,
      app.appName,
      {
        previousKeyId: keyId,
        newKeyId: rotated.record.id,
        graceSeconds,
      },
      actor,
    );
    return rotated;
  }

  /* ------------------------------------------------------------------ */
  /* Analytics and audit                                                */
  /* ------------------------------------------------------------------ */

  metrics(appId: string, since?: string) {
    this.get(appId);
    const sinceIso =
      since ?? new Date(Date.now() - 7 * 86_400_000).toISOString();
    return this.repository.metrics(appId, sinceIso);
  }

  auditHistory(appId: string, query: AuditQueryDto = {}) {
    this.get(appId);
    return this.audit.list({
      appId,
      action: query.action,
      limit: query.limit ?? 100,
    });
  }

  /* ------------------------------------------------------------------ */
  /* Portability                                                        */
  /* ------------------------------------------------------------------ */

  exportConfiguration(appId: string) {
    const app = this.get(appId);
    return {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      application: {
        appName: app.appName,
        slug: app.slug,
        description: app.description,
        appType: app.appType,
        environment: app.environment,
        tags: app.tags,
      },
      configurationVersion: app.configVersion,
      configuration: this.document(app),
      // Never exported: credentials, sessions, conversations, usage, audit.
    };
  }

  importConfiguration(
    document: {
      schemaVersion: number;
      application?: {
        appName?: string;
        slug?: string;
        description?: string;
        appType?: CreateApplicationDto['appType'];
        environment?: CreateApplicationDto['environment'];
        tags?: string[];
      };
      configuration?: AppConfigDocumentDto;
    },
    actor: string,
  ): AppResponse {
    if (document.schemaVersion !== 1) {
      throw new BadRequestException(
        `Unsupported configuration schema version '${document.schemaVersion}'.`,
      );
    }
    if (!document.application?.appName) {
      throw new BadRequestException('Imported configuration needs an appName.');
    }
    // Imported applications always start as drafts for review.
    return this.create(
      {
        appName: document.application.appName,
        slug: document.application.slug,
        description: document.application.description,
        appType: document.application.appType,
        environment: document.application.environment,
        tags: document.application.tags,
        config: document.configuration,
      },
      actor,
    );
  }

  private get credentialsService(): ApiKeysService {
    if (!this.apiKeys) {
      throw new ServiceUnavailableError(
        'Credential management is unavailable.',
      );
    }
    return this.apiKeys;
  }

  private backendIds(): string[] {
    return this.ner?.status.map((backend) => backend.id) ?? [];
  }

  private backendReadiness(): Array<{
    id: string;
    enabled: boolean;
    status: string;
    model?: string;
  }> {
    return this.ner?.readiness() ?? [];
  }

  private uniqueSlug(name: string): string {
    const base =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'app';
    return `${base}-${randomUUID().slice(0, 8)}`;
  }
}
