import { Module } from '@nestjs/common';
import { ProxyController } from './proxy.controller';
import { ProxyService } from './proxy.service';
import { LlmGatewayService } from './llm-gateway.service';
import { AppsModule } from '../apps/apps.module';
import { CustomRecognizersModule } from '../custom-recognizers/custom-recognizers.module';

@Module({
  imports: [AppsModule, CustomRecognizersModule],
  controllers: [ProxyController],
  providers: [ProxyService, LlmGatewayService],
})
export class ProxyModule {}
