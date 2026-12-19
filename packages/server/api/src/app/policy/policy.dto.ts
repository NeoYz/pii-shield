import { Type } from 'class-transformer';
import {
  IsArray,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { PolicyScopeType } from './policy.models';

export class CreatePolicyDraftDto {
  @IsObject()
  document!: Record<string, unknown>;
}

export class PolicyEntityDto {
  @IsString()
  entityType!: string;

  @IsNumber()
  @Min(0)
  @Max(1)
  score!: number;
}

export class SimulatePolicyDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsObject()
  request?: Record<string, unknown>;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PolicyEntityDto)
  entities!: PolicyEntityDto[];
}

export type { PolicyScopeType };
