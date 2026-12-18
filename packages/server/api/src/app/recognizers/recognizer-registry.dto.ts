import {
  IsArray,
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { CustomPatternDto } from '../custom-recognizers/custom-recognizers.dto';

export class UpdateRecognizerOverrideDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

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
}

export interface RecognizerView {
  key: string;
  name: string;
  entityType: string;
  source: 'default' | 'custom';
  enabled: boolean;
  overridden: boolean;
  context: string[];
  contextScore: number;
  patterns: Array<{ name: string; regex: string; score: number }>;
}
