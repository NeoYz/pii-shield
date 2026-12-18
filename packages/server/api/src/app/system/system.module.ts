import { Module } from '@nestjs/common';
import { SystemController } from './system.controller';
import { AppsModule } from '../apps/apps.module';
import { CustomRecognizersModule } from '../custom-recognizers/custom-recognizers.module';

@Module({
  imports: [AppsModule, CustomRecognizersModule],
  controllers: [SystemController],
})
export class SystemModule {}
