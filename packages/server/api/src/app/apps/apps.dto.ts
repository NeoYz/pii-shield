import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { STRATEGIES, Strategy } from '@pii-shield/core';

export const STRATEGY_VALUES: Strategy[] = STRATEGIES;

export const APP_ENVIRONMENTS = [
  'development',
  'staging',
  'production',
] as const;
export type AppEnvironment = (typeof APP_ENVIRONMENTS)[number];

export const APP_STATUSES = [
  'draft',
  'active',
  'disabled',
  'archived',
] as const;
export type AppStatus = (typeof APP_STATUSES)[number];

export const APP_TYPES = [
  'general',
  'customer-support',
  'hr',
  'healthcare',
  'financial',
  'legal',
  'developer',
  'custom',
] as const;
export type AppType = (typeof APP_TYPES)[number];

export const NER_BACKEND_IDS = ['llm', 'transformers', 'presidio'] as const;

/** Application-level runtime settings (stored as one JSON document). */
export type ModelAccessMode = 'inherit' | 'allowlist' | 'deny';
export type NerMode = 'inherit' | 'restricted' | 'disabled';

export interface AppSettings {
  /** Languages the application is expected to process (advisory). */
  languages: string[];
  /**
   * Model authorization semantics:
   * - inherit: `allowedModels` empty = every deployment model; non-empty = allowlist
   * - allowlist: only `allowedModels` (empty = deny all)
   * - deny: no model may be used
   */
  modelAccess: ModelAccessMode;
  /**
   * Detector semantics:
   * - inherit: `nerBackends` empty = all globally enabled backends
   * - restricted: exactly `nerBackends` (empty = regex-only)
   * - disabled: no async NER
   */
  nerMode: NerMode;
  allowedModels: string[];
  defaultModel?: string;
  streamingEnabled: boolean;
  structuredOutputs: boolean;
  toolCalling: boolean;
  /** Whether restoration (deanonymize / tool arguments) is permitted. */
  restoreEnabled: boolean;
  requestTimeoutMs?: number;
  maxOutputTokens?: number;
  /** Retention cap for this application's sessions (policy may shorten). */
  retentionSeconds?: number;
  loggingEnabled: boolean;
}

/**
 * Defaults for a new production draft. Nothing is silently enabled: the
 * operator must opt in to model access, detectors, tools, restoration and
 * structured output before activation.
 */
export const SECURE_DRAFT_SETTINGS: Partial<AppSettings> = {
  modelAccess: 'allowlist',
  nerMode: 'restricted',
  streamingEnabled: false,
  structuredOutputs: false,
  toolCalling: false,
  restoreEnabled: false,
  loggingEnabled: false,
};

export const DEFAULT_APP_SETTINGS: AppSettings = {
  languages: [],
  modelAccess: 'inherit',
  nerMode: 'inherit',
  allowedModels: [],
  streamingEnabled: true,
  structuredOutputs: true,
  toolCalling: true,
  restoreEnabled: true,
  loggingEnabled: true,
};

export class RegisterAppDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  appName!: string;
}

export class UpdateAppConfigDto {
  @IsString()
  @IsNotEmpty()
  entityType!: string;

  @IsIn(STRATEGY_VALUES)
  strategy!: Strategy;
}

export class AllowListDto {
  @IsArray()
  @IsString({ each: true })
  allowList!: string[];
}

export class EntityTypeAllowListDto {
  @IsArray()
  @IsString({ each: true })
  entityTypeAllowList!: string[];
}

export class EntityKeywordAllowListDto {
  @IsObject()
  entityKeywordAllowList!: Record<string, string[]>;
}

export class NerBackendsDto {
  @IsArray()
  @IsIn(NER_BACKEND_IDS, { each: true })
  nerBackends!: string[];
}

export class AppSettingsDto implements Partial<AppSettings> {
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  languages?: string[];

  @IsOptional()
  @IsIn(['inherit', 'allowlist', 'deny'])
  modelAccess?: ModelAccessMode;

  @IsOptional()
  @IsIn(['inherit', 'restricted', 'disabled'])
  nerMode?: NerMode;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedModels?: string[];

  @IsOptional()
  @IsString()
  defaultModel?: string;

  @IsOptional()
  @IsBoolean()
  streamingEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  structuredOutputs?: boolean;

  @IsOptional()
  @IsBoolean()
  toolCalling?: boolean;

  @IsOptional()
  @IsBoolean()
  restoreEnabled?: boolean;

  @IsOptional()
  @IsInt()
  @Min(100)
  @Max(600_000)
  requestTimeoutMs?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  maxOutputTokens?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(31_536_000)
  retentionSeconds?: number;

  @IsOptional()
  @IsBoolean()
  loggingEnabled?: boolean;
}

/** One application configuration document (draft or published). */
export class AppConfigDocumentDto {
  @IsOptional()
  @IsObject()
  strategies?: Record<string, Strategy>;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowList?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  entityTypeAllowList?: string[];

  @IsOptional()
  @IsObject()
  entityKeywordAllowList?: Record<string, string[]>;

  @IsOptional()
  @IsArray()
  @IsIn(NER_BACKEND_IDS, { each: true })
  nerBackends?: string[];

  @IsOptional()
  @ValidateNested()
  @Type(() => AppSettingsDto)
  settings?: AppSettingsDto;
}

/** Full creation payload; `appName` alone keeps the legacy call working. */
export class CreateApplicationDto extends RegisterAppDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message: 'slug must be lowercase alphanumeric with dashes',
  })
  @MaxLength(60)
  slug?: string;

  @IsOptional()
  @IsIn(APP_TYPES)
  appType?: AppType;

  @IsOptional()
  @IsIn(APP_ENVIRONMENTS)
  environment?: AppEnvironment;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  tags?: string[];

  @IsOptional()
  @IsString()
  templateId?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => AppConfigDocumentDto)
  config?: AppConfigDocumentDto;

  /** Validate and activate immediately instead of creating a draft. */
  @IsOptional()
  @IsBoolean()
  activate?: boolean;
}

export class UpdateApplicationDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  appName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @IsOptional()
  @IsIn(APP_ENVIRONMENTS)
  environment?: AppEnvironment;

  @IsOptional()
  @IsIn(APP_TYPES)
  appType?: AppType;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  owner?: string;
}

export const LIFECYCLE_ACTIONS = [
  'activate',
  'disable',
  'enable',
  'archive',
] as const;
export type LifecycleAction = (typeof LIFECYCLE_ACTIONS)[number];

export class LifecycleDto {
  @IsIn(LIFECYCLE_ACTIONS)
  action!: LifecycleAction;
}

export class ValidateConfigurationDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => AppConfigDocumentDto)
  config?: AppConfigDocumentDto;
}

export class PublishConfigurationDto {
  /** Optimistic concurrency: the version the editor started from. */
  @IsInt()
  @Min(0)
  expectedVersion!: number;

  @ValidateNested()
  @Type(() => AppConfigDocumentDto)
  config!: AppConfigDocumentDto;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

export class PublishDraftDto {
  @IsInt()
  @Min(0)
  expectedVersion!: number;
}

export class CloneApplicationDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  appName!: string;

  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  @MaxLength(60)
  slug?: string;
}

export class CreateAppCredentialDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name!: string;

  @IsOptional()
  @IsIn(['user', 'admin'])
  role?: 'user' | 'admin';

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  scopes?: string[];

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(3650)
  expiresInDays?: number;
}

export class ListApplicationsQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsOptional()
  @IsIn(APP_STATUSES)
  status?: AppStatus;

  @IsOptional()
  @IsIn(APP_ENVIRONMENTS)
  environment?: AppEnvironment;

  @IsOptional()
  @IsIn(APP_TYPES)
  appType?: AppType;

  @IsOptional()
  @IsIn(['name', 'createdAt', 'updatedAt', 'status', 'environment'])
  sort?: 'name' | 'createdAt' | 'updatedAt' | 'status' | 'environment';

  @IsOptional()
  @IsIn(['asc', 'desc'])
  order?: 'asc' | 'desc';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class AuditQueryDto {
  @IsOptional()
  @IsString()
  action?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  limit?: number;
}

/* Response shape shared by the admin UI */
export interface AppResponse {
  appId: string;
  appName: string;
  config: Record<string, Strategy>;
  allowList: string[];
  entityTypeAllowList: string[];
  entityKeywordAllowList: Record<string, string[]>;
  /** Async NER backends for this app; empty = global defaults. */
  nerBackends: string[];
  createdAt: string;
  // V2 metadata
  slug: string;
  description: string;
  appType: AppType;
  environment: AppEnvironment;
  status: AppStatus;
  tags: string[];
  createdBy: string;
  updatedBy: string;
  updatedAt: string;
  configVersion: number;
  settings: AppSettings;
}

export class AppDetailResponse implements AppResponse {
  appId!: string;
  appName!: string;
  config!: Record<string, Strategy>;
  allowList!: string[];
  entityTypeAllowList!: string[];
  entityKeywordAllowList!: Record<string, string[]>;
  nerBackends!: string[];
  createdAt!: string;
  slug!: string;
  description!: string;
  appType!: AppType;
  environment!: AppEnvironment;
  status!: AppStatus;
  tags!: string[];
  createdBy!: string;
  updatedBy!: string;
  updatedAt!: string;
  configVersion!: number;
  settings!: AppSettings;
}

export class RegisterAppResponse {
  appId!: string;
  appName!: string;
  config!: Record<string, Strategy>;
}

export class ImportedApplicationMetaDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  appName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  slug?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsIn(APP_TYPES)
  appType?: AppType;

  @IsOptional()
  @IsIn(APP_ENVIRONMENTS)
  environment?: AppEnvironment;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];
}

export class ImportApplicationDto {
  @IsInt()
  @Min(1)
  schemaVersion!: number;

  @ValidateNested()
  @Type(() => ImportedApplicationMetaDto)
  application!: ImportedApplicationMetaDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => AppConfigDocumentDto)
  configuration?: AppConfigDocumentDto;
}
