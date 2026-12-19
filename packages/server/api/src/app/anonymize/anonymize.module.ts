import { Module } from '@nestjs/common';
import { AnonymizeController } from './anonymize.controller';
import { AnonymizeService } from './anonymize.service';
import { AppsModule } from '../apps/apps.module';
import { BillingModule } from '../billing/billing.module';
import { CustomRecognizersModule } from '../custom-recognizers/custom-recognizers.module';
import { PolicyModule } from '../policy/policy.module';

@Module({
  imports: [AppsModule, BillingModule, CustomRecognizersModule, PolicyModule],
  controllers: [AnonymizeController],
  providers: [AnonymizeService],
})
export class AnonymizeModule {}
