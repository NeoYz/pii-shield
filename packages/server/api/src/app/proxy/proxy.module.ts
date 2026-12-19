import { Module } from '@nestjs/common';
import { ProxyController } from './proxy.controller';
import { ProxyService } from './proxy.service';
import { LlmGatewayService } from './llm-gateway.service';
import { AppsModule } from '../apps/apps.module';
import { CustomRecognizersModule } from '../custom-recognizers/custom-recognizers.module';
import { BillingModule } from '../billing/billing.module';
import { PolicyModule } from '../policy/policy.module';

@Module({
  imports: [AppsModule, CustomRecognizersModule, BillingModule, PolicyModule],
  controllers: [ProxyController],
  providers: [ProxyService, LlmGatewayService],
})
export class ProxyModule {}
