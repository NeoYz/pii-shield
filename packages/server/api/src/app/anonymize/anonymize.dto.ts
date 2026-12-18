import {
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
} from 'class-validator';

export class AnonymizeDto {
  @IsString()
  @IsNotEmpty()
  text!: string;

  @IsOptional()
  @IsString()
  language?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowList?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  entityTypeAllowList?: string[];
}

export class DetectDto extends AnonymizeDto {}

export class DeanonymizeDto {
  @IsString()
  @IsNotEmpty()
  id!: string;

  @IsString()
  text!: string;

  @IsOptional()
  @IsBoolean()
  includeHashed?: boolean;

  @IsOptional()
  @IsBoolean()
  includeEncrypted?: boolean;
}
