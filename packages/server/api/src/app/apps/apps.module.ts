import { forwardRef, Module } from '@nestjs/common';
import { AppsController } from './apps.controller';
import { AppsRepository } from './apps.repository';
import { AppsService } from './apps.service';
import { PolicyModule } from '../policy/policy.module';

@Module({
  imports: [forwardRef(() => PolicyModule)],
  controllers: [AppsController],
  providers: [AppsRepository, AppsService],
  exports: [AppsService],
})
export class AppsModule {}
