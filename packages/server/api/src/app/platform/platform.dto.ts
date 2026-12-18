import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class UpdateAppearanceDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  websiteName?: string;

  @IsOptional()
  @Matches(/^#[0-9a-fA-F]{6}$/, {
    message: 'primaryColor must be a hex color like #6e41e2',
  })
  primaryColor?: string;

  @IsOptional()
  @IsString()
  logoIconUrl?: string;

  @IsOptional()
  @IsString()
  fullLogoUrl?: string;

  @IsOptional()
  @IsString()
  favIconUrl?: string;
}

export class UpdatePlanDto {
  @IsOptional()
  @IsBoolean()
  customAppearanceEnabled?: boolean;
}

export class UpdatePlatformSettingsDto {
  @IsOptional()
  @IsIn(['en', 'fa', 'ar'])
  defaultLanguage?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be a 3-letter ISO code' })
  currency?: string;

  @IsOptional()
  @IsIn(['generic', 'in', 'us', 'eu', 'ir'])
  regionPack?: string;
}
