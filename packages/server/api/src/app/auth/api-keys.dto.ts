import {
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { ApiKeyRole } from './api-keys.repository';
import { API_KEY_SCOPES } from './scopes';

export const API_KEY_ROLES: ApiKeyRole[] = ['user', 'admin', 'platform-admin'];

export class CreateApiKeyDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name!: string;

  @IsIn(API_KEY_ROLES)
  role!: ApiKeyRole;

  /** Bind the key to one application (it cannot act for another). */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  appId?: string;

  /** Days until the key stops authenticating (1..3650). */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(3650)
  expiresInDays?: number;

  /**
   * Endpoint scopes. Omit for `["*"]` (full role access). A scoped key is
   * deny-by-default outside endpoints annotated with one of its scopes.
   */
  @IsOptional()
  @IsArray()
  @IsIn(API_KEY_SCOPES, { each: true })
  scopes?: string[];
}
