import { Module } from '@nestjs/common';
import { CustomRecognizersController } from './custom-recognizers.controller';
import { CustomRecognizersRepository } from './custom-recognizers.repository';
import { CustomRecognizersService } from './custom-recognizers.service';
import { RecognizerOverridesRepository } from '../recognizers/recognizer-overrides.repository';
import { RecognizerRegistryService } from '../recognizers/recognizer-registry.service';
import { RecognizerRegistryController } from '../recognizers/recognizer-registry.controller';

@Module({
  controllers: [CustomRecognizersController, RecognizerRegistryController],
  providers: [
    CustomRecognizersRepository,
    CustomRecognizersService,
    RecognizerOverridesRepository,
    RecognizerRegistryService,
  ],
  exports: [RecognizerRegistryService],
})
export class CustomRecognizersModule {}
