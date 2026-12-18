import { Controller, Get, Query } from '@nestjs/common';
import { AuditService } from './audit.service';
import { RequireAdmin } from '../auth/auth.decorators';

@Controller('audit-log')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @RequireAdmin()
  list(
    @Query('appId') appId?: string,
    @Query('action') action?: string,
    @Query('limit') limit?: string,
  ) {
    return this.audit.list({
      appId,
      action,
      limit: limit ? Number(limit) : undefined,
    });
  }
}
