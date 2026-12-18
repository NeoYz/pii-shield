import { Body, Controller, Get, Post } from '@nestjs/common';
import { IsInt, IsOptional, Min } from 'class-validator';
import { RetentionService, RetentionSettings } from './retention.service';
import {
  CurrentPrincipal,
  RequirePlatformAdmin,
} from '../auth/auth.decorators';
import { Principal } from '../auth/principal';

export class UpdateRetentionDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  auditDays?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  usageDays?: number;
}

@Controller('retention')
export class RetentionController {
  constructor(private readonly retention: RetentionService) {}

  @Get()
  @RequirePlatformAdmin()
  getSettings(): RetentionSettings {
    return this.retention.getSettings();
  }

  @Post('run')
  @RequirePlatformAdmin()
  run() {
    return this.retention.run();
  }

  @Post('settings')
  @RequirePlatformAdmin()
  update(
    @Body() dto: UpdateRetentionDto,
    @CurrentPrincipal() principal: Principal,
  ): RetentionSettings {
    return this.retention.updateSettings(dto, principal.name);
  }
}
