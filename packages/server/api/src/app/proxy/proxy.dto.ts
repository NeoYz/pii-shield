import { IsDefined, IsOptional, IsString, MinLength } from 'class-validator';

export class ProxyChatDto {
  @IsString()
  @MinLength(1)
  conversationId!: string;

  @IsString()
  @MinLength(1)
  text!: string;

  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  system?: string;
}

export class ProxyToolResultDto {
  @IsString()
  @MinLength(1)
  conversationId!: string;

  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  toolName?: string;

  @IsDefined()
  result!: unknown;
}
