import { forwardRef, Module } from '@nestjs/common';
import { AppsModule } from '../apps/apps.module';
import { PolicyController } from './policy.controller';
import { PolicyRepository } from './policy.repository';
import { PolicyService } from './policy.service';

@Module({
  imports: [forwardRef(() => AppsModule)],
  controllers: [PolicyController],
  providers: [PolicyRepository, PolicyService],
  exports: [PolicyService],
})
export class PolicyModule {}
