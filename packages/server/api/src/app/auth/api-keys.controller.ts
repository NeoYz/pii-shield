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
    const { key, record } = this.apiKeys.create(dto);
    this.audit.record(
      'API_KEY_CREATED',
      record.id,
      record.name,
      { role: record.role },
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
