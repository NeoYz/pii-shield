import { IsArray, IsIn, IsNotEmpty, IsObject, IsString } from 'class-validator';
import { STRATEGIES, Strategy } from '../pii/engine/types';

export const STRATEGY_VALUES: Strategy[] = STRATEGIES;

export class RegisterAppDto {
  @IsString()
  @IsNotEmpty()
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

export const NER_BACKEND_IDS = ['llm', 'transformers', 'presidio'] as const;

export class NerBackendsDto {
  @IsArray()
  @IsIn(NER_BACKEND_IDS, { each: true })
  nerBackends!: string[];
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
}

export class RegisterAppResponse {
  appId!: string;
  appName!: string;
  config!: Record<string, Strategy>;
}
