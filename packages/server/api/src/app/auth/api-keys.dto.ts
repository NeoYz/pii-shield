import { IsIn, IsString, MaxLength, MinLength } from 'class-validator';
import { ApiKeyRole } from './api-keys.repository';

export const API_KEY_ROLES: ApiKeyRole[] = ['user', 'admin', 'platform-admin'];

export class CreateApiKeyDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name!: string;

  @IsIn(API_KEY_ROLES)
  role!: ApiKeyRole;
}
