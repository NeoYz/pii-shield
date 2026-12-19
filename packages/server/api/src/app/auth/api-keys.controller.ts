import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
} from '@nestjs/common';
import { ApiKeysService } from './api-keys.service';
import { CreateApiKeyDto } from './api-keys.dto';
import { CurrentPrincipal, RequirePlatformAdmin } from './auth.decorators';
import { Principal } from './principal';
import { AuditService } from '../audit/audit.service';

@Controller('api-keys')
export class ApiKeysController {
  constructor(
    private readonly apiKeys: ApiKeysService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePlatformAdmin()
  list() {
    return this.apiKeys.list();
  }

  @Post()
  @RequirePlatformAdmin()
  create(
    @Body() dto: CreateApiKeyDto,
    @CurrentPrincipal() principal: Principal,
  ) {
    const { key, record } = this.apiKeys.create({
      name: dto.name,
      role: dto.role,
      appId: dto.appId ?? null,
      expiresAt:
        dto.expiresInDays !== undefined
          ? Math.floor(Date.now() / 1000) + dto.expiresInDays * 86_400
          : null,
      scopes: dto.scopes,
    });
    this.audit.record(
      'API_KEY_CREATED',
      record.id,
      record.name,
      {
        role: record.role,
        appId: record.appId,
        expiresAt: record.expiresAt,
        scopes: record.scopes,
      },
      principal.name,
    );
    return { ...record, key };
  }

  @Delete(':id')
  @RequirePlatformAdmin()
  @HttpCode(204)
  revoke(@Param('id') id: string, @CurrentPrincipal() principal: Principal) {
    this.apiKeys.revoke(id);
    this.audit.record('API_KEY_REVOKED', id, '', '', principal.name);
  }
}
