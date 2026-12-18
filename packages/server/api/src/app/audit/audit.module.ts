import { Global, Module } from '@nestjs/common';
import { AuditController } from './audit.controller';
import { AuditRepository, AuditService } from './audit.service';

@Global()
@Module({
  controllers: [AuditController],
  providers: [AuditRepository, AuditService],
  exports: [AuditService],
})
export class AuditModule {}
