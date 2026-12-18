import { Global, Module } from '@nestjs/common';
import { SettingsRepository } from './settings.repository';
import { FinetunedModelsRepository } from './finetuned-models.repository';

@Global()
@Module({
  providers: [SettingsRepository, FinetunedModelsRepository],
  exports: [SettingsRepository, FinetunedModelsRepository],
})
export class SettingsModule {}
