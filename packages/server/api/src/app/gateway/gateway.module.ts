import { Module } from '@nestjs/common';
import { AppsModule } from '../apps/apps.module';
import { BillingModule } from '../billing/billing.module';
import { CustomRecognizersModule } from '../custom-recognizers/custom-recognizers.module';
import { PolicyModule } from '../policy/policy.module';
import { OpenAiGatewayController } from './openai-gateway.controller';
import { OpenAiGatewayService } from './openai-gateway.service';
import { ProviderRegistry } from './provider-registry';

@Module({
  imports: [AppsModule, BillingModule, CustomRecognizersModule, PolicyModule],
  controllers: [OpenAiGatewayController],
  providers: [ProviderRegistry, OpenAiGatewayService],
  exports: [ProviderRegistry, OpenAiGatewayService],
})
export class GatewayModule {}
