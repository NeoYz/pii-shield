import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class CustomPatternDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsString()
  @IsNotEmpty()
  regex!: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  score?: number;
}

export class CreateCustomRecognizerDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsString()
  @IsNotEmpty()
  entityType!: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CustomPatternDto)
  patterns!: CustomPatternDto[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  context?: string[];

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  contextScore?: number;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class UpdateCustomRecognizerDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  entityType?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CustomPatternDto)
  patterns?: CustomPatternDto[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  context?: string[];

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  contextScore?: number;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}
