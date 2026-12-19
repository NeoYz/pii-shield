import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  forwardRef,
  Inject,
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
  DEFAULT_APP_SETTINGS,
  SECURE_DRAFT_SETTINGS,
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
import { AuditAction, AuditService } from '../audit/audit.service';
import {
  DEFAULT_STRATEGIES,
  STRATEGIES,
  TenantContext,
} from '@pii-shield/core';
import { TelemetryService } from '../telemetry/telemetry.service';
import { NerCoordinator } from '../pii/recognizers/ner-coordinator';
import { ApiKeysService } from '../auth/api-keys.service';
import { ApiKeyRecord } from '../auth/api-keys.repository';
import { PiiService } from '../pii/pii.service';
import { ProviderRegistry } from '../gateway/provider-registry';
import { PolicyService } from '../policy/policy.service';
import { requestedNerBackends } from '../policy/privacy-pipeline';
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
    @Optional() private readonly pii?: PiiService,
    @Optional() private readonly providers?: ProviderRegistry,
    @Optional()
    @Inject(forwardRef(() => PolicyService))
    private readonly policies?: PolicyService,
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
    const secureDraft =
      status === 'draft' && (dto.environment ?? 'production') === 'production';
    const base: Partial<AppConfigDocument> = {
      strategies: template
        ? { ...template.strategies }
        : { ...DEFAULT_STRATEGIES },
      settings: {
        ...DEFAULT_APP_SETTINGS,
        ...(secureDraft ? SECURE_DRAFT_SETTINGS : {}),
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
      if (
        app.settings.modelAccess === 'allowlist' &&
        app.settings.allowedModels.length === 0
      ) {
        throw new BadRequestException(
          'Application is in allowlist model mode without any allowed model. Configure models or set modelAccess=deny explicitly.',
        );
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

  /**
   * The single configuration mutation pipeline. Every runtime-affecting
   * change (legacy field endpoints included) is validated, checked against
   * the active version, persisted as an immutable snapshot and audited.
   */
  private applyConfigurationSnapshot(input: {
    appId: string;
    actor: string;
    changes: Partial<AppConfigDocument>;
    expectedVersion?: number;
    auditAction: AuditAction;
    auditSummary: (app: AppResponse) => Record<string, unknown>;
    comment?: string;
  }): AppResponse {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const app = this.get(input.appId);
      if (
        input.expectedVersion !== undefined &&
        app.configVersion !== input.expectedVersion
      ) {
        throw new ConflictException(
          'The application configuration changed since it was loaded; reload and retry.',
        );
      }
      const candidate = mergeConfiguration(this.document(app), input.changes);
      const validation = this.validateConfiguration(input.appId, {
        config: candidate,
      });
      if (!validation.valid) {
        throw new BadRequestException({
          message: 'Configuration is invalid.',
          errors: validation.errors,
        });
      }
      const result = this.repository.publish({
        appId: input.appId,
        expectedVersion: app.configVersion,
        document: validation.effective,
        actor: input.actor,
        comment: input.comment,
      });
      if (result.ok) {
        this.audit.record(
          input.auditAction,
          input.appId,
          result.app.appName,
          input.auditSummary(result.app),
          input.actor,
        );
        return result.app;
      }
      // A concurrent writer won between read and update; retry only when the
      // caller did not pin a version.
      if (input.expectedVersion !== undefined) break;
    }
    throw new ConflictException(
      'The application configuration changed concurrently; reload and retry.',
    );
  }

  updateConfig(
    appId: string,
    dto: UpdateAppConfigDto,
    actor: string,
  ): AppResponse {
    const app = this.get(appId);
    return this.applyConfigurationSnapshot({
      appId,
      actor,
      changes: {
        strategies: { ...app.config, [dto.entityType]: dto.strategy },
      },
      auditAction: 'CONFIG_UPDATED',
      auditSummary: (updated) => ({
        entityType: dto.entityType,
        strategy: dto.strategy,
        configVersion: updated.configVersion,
      }),
    });
  }

  setAllowList(appId: string, allowList: string[], actor: string): AppResponse {
    return this.applyConfigurationSnapshot({
      appId,
      actor,
      changes: { allowList },
      auditAction: 'ALLOW_LIST_UPDATED',
      // Never record the values themselves: they may be names or other PII.
      auditSummary: (updated) => ({
        entries: allowList.length,
        configVersion: updated.configVersion,
      }),
    });
  }

  setEntityTypeAllowList(
    appId: string,
    list: string[],
    actor: string,
  ): AppResponse {
    return this.applyConfigurationSnapshot({
      appId,
      actor,
      changes: { entityTypeAllowList: list },
      auditAction: 'ENTITY_TYPE_ALLOW_LIST_UPDATED',
      auditSummary: (updated) => ({
        entityTypes: [...list].sort(),
        configVersion: updated.configVersion,
      }),
    });
  }

  setEntityKeywordAllowList(
    appId: string,
    list: Record<string, string[]>,
    actor: string,
  ): AppResponse {
    return this.applyConfigurationSnapshot({
      appId,
      actor,
      changes: { entityKeywordAllowList: list },
      auditAction: 'ENTITY_KEYWORD_ALLOW_LIST_UPDATED',
      auditSummary: (updated) => ({
        entityTypes: Object.keys(list).sort(),
        entries: Object.values(list).reduce(
          (total, values) => total + values.length,
          0,
        ),
        configVersion: updated.configVersion,
      }),
    });
  }

  setNerBackends(
    appId: string,
    backends: string[],
    actor: string,
  ): AppResponse {
    return this.applyConfigurationSnapshot({
      appId,
      actor,
      changes: { nerBackends: backends },
      auditAction: 'NER_BACKENDS_UPDATED',
      auditSummary: (updated) => ({
        nerBackends: [...backends].sort(),
        configVersion: updated.configVersion,
      }),
    });
  }

  updateSettings(
    appId: string,
    settings: Partial<AppSettings>,
    actor: string,
  ): AppResponse {
    const app = this.get(appId);
    return this.applyConfigurationSnapshot({
      appId,
      actor,
      changes: { settings: { ...app.settings, ...settings } },
      auditAction: 'APP_SETTINGS_UPDATED',
      auditSummary: (updated) => ({
        fields: Object.keys(settings).sort(),
        configVersion: updated.configVersion,
      }),
    });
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

    // Entity taxonomy: custom recognizers can extend it at runtime, so an
    // unknown type is a warning rather than a hard rejection.
    const supported = new Set(this.pii?.supportedEntities ?? []);
    if (supported.size) {
      for (const entity of Object.keys(document.strategies)) {
        if (!supported.has(entity)) {
          warnings.push({
            field: `strategies.${entity}`,
            message: `Entity type '${entity}' is not in the current taxonomy (a custom recognizer may add it).`,
          });
        }
      }
    }

    // Model references are checked against the real provider registry.
    const catalog = this.providers?.listModels().map((model) => model.id) ?? [];
    if (catalog.length) {
      for (const model of settings.allowedModels) {
        if (!catalog.includes(model)) {
          errors.push({
            field: 'settings.allowedModels',
            message: `Model '${model}' is not advertised by the deployment.`,
          });
        }
      }
      if (settings.defaultModel && !catalog.includes(settings.defaultModel)) {
        errors.push({
          field: 'settings.defaultModel',
          message: `Default model '${settings.defaultModel}' is not advertised by the deployment.`,
        });
      }
    } else if (settings.allowedModels.length) {
      warnings.push({
        field: 'settings.allowedModels',
        message: 'The provider catalog is unavailable in this context.',
      });
    }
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
    if (
      settings.modelAccess === 'allowlist' &&
      !settings.allowedModels.length
    ) {
      warnings.push({
        field: 'settings.modelAccess',
        message:
          'Allowlist mode with no models denies every model request (deny-all by design).',
      });
    }
    if (settings.modelAccess === 'deny') {
      warnings.push({
        field: 'settings.modelAccess',
        message: 'Every model request will be rejected (explicit deny-all).',
      });
    }

    // Detector configuration against real readiness.
    const policy = this.policies?.effectiveForRequest({ appId });
    const { requested, enabled } = requestedNerBackends(
      { nerBackends: document.nerBackends, settings },
      this.ner?.backends ?? [],
    );
    const readiness = new Map(
      this.backendReadiness().map((backend) => [backend.id, backend]),
    );
    const requiredCoverage = policy?.minimumDetectionCoverage ?? 0;
    for (const backend of requested) {
      const state = readiness.get(backend);
      const status = state?.status ?? 'not configured';
      if (status !== 'ready') {
        const issue = {
          field: 'nerBackends',
          message: `Backend '${backend}' is ${status}, not verified ready.`,
        };
        if (requiredCoverage > 0) errors.push(issue);
        else warnings.push(issue);
      }
    }
    if (requiredCoverage > 0) {
      if (!enabled) {
        errors.push({
          field: 'nerBackends',
          message:
            'The effective policy requires detection coverage but no NER backend would run.',
        });
      }
    } else if (
      settings.nerMode === 'restricted' &&
      !document.nerBackends.length
    ) {
      warnings.push({
        field: 'nerBackends',
        message:
          'Restricted detector mode with no backends = regex-only detection.',
      });
    }
    if (settings.nerMode === 'disabled') {
      warnings.push({
        field: 'settings.nerMode',
        message: 'Async NER is explicitly disabled for this application.',
      });
    }

    // Retention can only be shortened by a parent policy.
    if (
      policy?.maxRetentionSeconds !== undefined &&
      settings.retentionSeconds !== undefined &&
      settings.retentionSeconds > policy.maxRetentionSeconds
    ) {
      errors.push({
        field: 'settings.retentionSeconds',
        message: `Retention ${settings.retentionSeconds}s exceeds the parent policy limit ${policy.maxRetentionSeconds}s.`,
      });
    }

    // Restoration is a policy intersection too.
    if (settings.restoreEnabled) {
      if (policy?.restoreRoles && policy.restoreRoles.length === 0) {
        warnings.push({
          field: 'settings.restoreEnabled',
          message:
            'The effective policy allows no project role to restore PII.',
        });
      }
    } else {
      warnings.push({
        field: 'settings.restoreEnabled',
        message:
          'Restoration is disabled: /deanonymize and tool-argument restoration will be refused.',
      });
    }
    if (!settings.toolCalling && settings.restoreEnabled) {
      warnings.push({
        field: 'settings.toolCalling',
        message:
          'Tool calling is disabled, so tool-argument restoration cannot be used.',
      });
    }

    // Allow-list entries outside a parent allow-list are ignored at runtime.
    if (policy?.allowList !== undefined) {
      const parent = new Set(
        policy.allowList.map((entry) => entry.toLowerCase()),
      );
      for (const entry of document.allowList) {
        if (!parent.has(entry.toLowerCase())) {
          warnings.push({
            field: 'allowList',
            message: `Entry '${entry}' is outside the parent policy allow-list and will be ignored.`,
          });
        }
      }
    }
    if (policy?.entityTypeAllowList !== undefined) {
      const parent = new Set(policy.entityTypeAllowList);
      for (const entity of document.entityTypeAllowList) {
        if (!parent.has(entity)) {
          warnings.push({
            field: 'entityTypeAllowList',
            message: `Entity type '${entity}' is outside the parent policy allow-list and will be ignored.`,
          });
        }
      }
    }
    if (settings.languages.length === 0) {
      warnings.push({
        field: 'settings.languages',
        message:
          'No expected languages configured; detection is language-agnostic but NER quality varies.',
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
        // Free text is never written to the audit log.
        commentPresent: Boolean(dto.comment),
        nerBackends: result.app.nerBackends,
        entities: Object.keys(result.app.config).length,
      },
      actor,
    );
    return result.app;
  }

  /* ------------------------------------------------------------------ */
  /* Draft lifecycle                                                    */
  /* ------------------------------------------------------------------ */

  /**
   * Save a draft without touching the active configuration. Drafts live in
   * `app_config_versions` (status `draft`) and are never read by the runtime,
   * so live requests keep a consistent active snapshot.
   */
  saveDraft(appId: string, dto: ValidateConfigurationDto, actor: string) {
    const app = this.get(appId);
    const candidate = mergeConfiguration(this.document(app), {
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
      ...(dto.config?.settings
        ? { settings: { ...app.settings, ...dto.config.settings } }
        : {}),
    });
    const validation = this.validateConfiguration(appId, { config: candidate });
    if (!validation.valid) {
      throw new BadRequestException({
        message: 'Draft configuration is invalid.',
        errors: validation.errors,
      });
    }
    const draft = this.repository.saveDraft({
      appId,
      version: app.configVersion + 1,
      document: validation.effective,
      actor,
    });
    this.audit.record(
      'APP_CONFIG_DRAFT_SAVED',
      appId,
      app.appName,
      {
        version: draft.version,
        fields: Object.keys(dto.config ?? {}).sort(),
      },
      actor,
    );
    return {
      draft,
      diff: diffConfiguration(this.document(app), validation.effective),
    };
  }

  getDraft(appId: string) {
    const app = this.get(appId);
    const draft = this.repository.getDraft(appId);
    return {
      appId,
      activeVersion: app.configVersion,
      active: this.document(app),
      draft: draft?.document ?? null,
      draftVersion: draft?.version ?? null,
      updatedAt: draft?.createdAt ?? null,
      diff: draft ? diffConfiguration(this.document(app), draft.document) : [],
    };
  }

  discardDraft(appId: string, actor: string): void {
    const app = this.get(appId);
    const discarded = this.repository.discardDraft(appId);
    if (!discarded) {
      throw new NotFoundException('There is no draft to discard.');
    }
    this.audit.record(
      'APP_CONFIG_DRAFT_DISCARDED',
      appId,
      app.appName,
      { version: app.configVersion + 1 },
      actor,
    );
  }

  publishDraft(
    appId: string,
    expectedVersion: number,
    actor: string,
  ): AppResponse {
    const draft = this.repository.getDraft(appId);
    if (!draft) throw new NotFoundException('There is no draft to publish.');
    return this.applyConfigurationSnapshot({
      appId,
      actor,
      changes: draft.document,
      expectedVersion,
      auditAction: 'APP_CONFIG_PUBLISHED',
      auditSummary: (app) => ({
        version: app.configVersion,
        fromDraft: true,
      }),
    });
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
      structuredOutput?: boolean;
      toolCalling?: boolean;
    },
  ): void {
    if (!app) return;
    const settings = app.settings;
    if (request.model && !this.modelAllowed(app, request.model)) {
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
    if (request.structuredOutput && !settings.structuredOutputs) {
      throw new ForbiddenException(
        'Structured outputs are disabled for this application.',
      );
    }
    if (request.toolCalling && !settings.toolCalling) {
      throw new ForbiddenException(
        'Tool calling is disabled for this application.',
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

  /** Whether one model may be used under the application's access mode. */
  modelAllowed(app: AppResponse | null, model: string): boolean {
    if (!app) return true;
    const settings = app.settings;
    const mode = settings.modelAccess ?? 'inherit';
    if (mode === 'deny') return false;
    if (mode === 'allowlist') return settings.allowedModels.includes(model);
    return (
      settings.allowedModels.length === 0 ||
      settings.allowedModels.includes(model)
    );
  }

  /** Filter an advertised model catalog for one application. */
  visibleModels(app: AppResponse | null, models: string[]): string[] {
    return models.filter((model) => this.modelAllowed(app, model));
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
      projectId: new TenantContext().projectId,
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

/** Merge a partial configuration document over the active snapshot. */
export function mergeConfiguration(
  base: AppConfigDocument,
  changes: Partial<AppConfigDocument>,
): AppConfigDocument {
  return {
    strategies: changes.strategies
      ? { ...changes.strategies }
      : base.strategies,
    allowList: changes.allowList ?? base.allowList,
    entityTypeAllowList:
      changes.entityTypeAllowList ?? base.entityTypeAllowList,
    entityKeywordAllowList:
      changes.entityKeywordAllowList ?? base.entityKeywordAllowList,
    nerBackends: changes.nerBackends ?? base.nerBackends,
    settings: { ...base.settings, ...(changes.settings ?? {}) },
  };
}

export interface ConfigurationChange {
  path: string;
  before: unknown;
  after: unknown;
}

/**
 * Structural diff of two configuration documents. Arrays are compared as a
 * whole (a change to one allow-list entry shows the complete new list); the
 * response is admin-only and never written to the audit log.
 */
export function diffConfiguration(
  before: AppConfigDocument,
  after: AppConfigDocument,
): ConfigurationChange[] {
  const changes: ConfigurationChange[] = [];
  const walk = (prefix: string, left: unknown, right: unknown): void => {
    const leftJson = JSON.stringify(left);
    const rightJson = JSON.stringify(right);
    if (leftJson === rightJson) return;
    const bothObjects =
      left &&
      right &&
      typeof left === 'object' &&
      typeof right === 'object' &&
      !Array.isArray(left) &&
      !Array.isArray(right);
    if (!bothObjects) {
      changes.push({ path: prefix, before: left, after: right });
      return;
    }
    const keys = new Set([
      ...Object.keys(left as Record<string, unknown>),
      ...Object.keys(right as Record<string, unknown>),
    ]);
    for (const key of [...keys].sort()) {
      walk(
        prefix ? `${prefix}.${key}` : key,
        (left as Record<string, unknown>)[key],
        (right as Record<string, unknown>)[key],
      );
    }
  };
  walk('', before, after);
  return changes;
}

/** Clamp a rotation grace period to a finite 0..7 day integer. */
export function boundedGraceSeconds(raw: string | number | undefined): number {
  const value = Number(raw ?? 86_400);
  if (!Number.isFinite(value)) return 86_400;
  return Math.min(Math.max(Math.floor(value), 0), 604_800);
}
