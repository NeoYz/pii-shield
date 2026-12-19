import { Global, Module } from '@nestjs/common';
import { PiiEngine } from '@pii-shield/core';
import { createDefaultRecognizers } from './recognizers';
import { PiiService } from './pii.service';
import { LlmNerRecognizer, llmNerSettingsFromEnv } from './recognizers/llm-ner';
import { loadCustomRecognizerConfig } from './recognizers/custom';
import { SettingsRepository } from '../settings/settings.repository';
import { parsePlatformSettings } from '../platform/platform.models';
import {
  TransformersNerRecognizer,
  transformersNerSettingsFromEnv,
} from './recognizers/transformers-ner';
import {
  PresidioNerRecognizer,
  presidioNerSettingsFromEnv,
} from './recognizers/presidio-ner';
import { NerCoordinator } from './recognizers/ner-coordinator';
import {
  LlmNerBackend,
  NER_BACKENDS,
  PresidioNerBackend,
  TransformersNerBackend,
} from './recognizers/ner-backends';
import { NerModelService } from './ner-model.service';

@Global()
@Module({
  providers: [
    {
      provide: PiiEngine,
      useFactory: (settings: SettingsRepository) => {
        const custom = loadCustomRecognizerConfig(
          process.env.CUSTOM_RECOGNIZERS_FILE ??
            'config/custom_recognizers.yml',
        );
        return new PiiEngine(
          [
            ...createDefaultRecognizers({
              regionPack: () =>
                parsePlatformSettings(settings.get('platform.settings'))
                  .regionPack,
            }),
            ...custom.recognizers,
          ],
          {
            scoreThreshold: Number(process.env.SCORE_THRESHOLD ?? 0.35),
            globalAllowList: custom.globalAllowList,
          },
        );
      },
      inject: [SettingsRepository],
    },
    {
      provide: LlmNerRecognizer,
      useFactory: () => new LlmNerRecognizer(llmNerSettingsFromEnv()),
    },
    {
      provide: TransformersNerRecognizer,
      useFactory: () =>
        new TransformersNerRecognizer(transformersNerSettingsFromEnv()),
    },
    {
      provide: PresidioNerRecognizer,
      useFactory: () => new PresidioNerRecognizer(presidioNerSettingsFromEnv()),
    },
    {
      provide: NER_BACKENDS,
      useFactory: (
        llm: LlmNerRecognizer,
        transformers: TransformersNerRecognizer,
        presidio: PresidioNerRecognizer,
      ) => [
        new LlmNerBackend(llm),
        new TransformersNerBackend(transformers),
        new PresidioNerBackend(presidio),
      ],
      inject: [
        LlmNerRecognizer,
        TransformersNerRecognizer,
        PresidioNerRecognizer,
      ],
    },
    NerCoordinator,
    NerModelService,
    PiiService,
  ],
  exports: [
    PiiEngine,
    PiiService,
    LlmNerRecognizer,
    TransformersNerRecognizer,
    PresidioNerRecognizer,
    NerCoordinator,
    NerModelService,
  ],
})
export class PiiModule {}
