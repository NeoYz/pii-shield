import { Injectable, OnModuleInit } from '@nestjs/common';
import { SettingsRepository } from '../settings/settings.repository';
import { FinetunedModelsRepository } from '../settings/finetuned-models.repository';
import { TenantService } from '../projects/tenant.service';
import { TransformersNerRecognizer } from './recognizers/transformers-ner';

export const NER_MODEL_SETTING = 'transformers_ner_model';

export interface NerModelOption {
  id: string;
  label: string;
  language: string;
  note: string;
}

/**
 * Curated models shown in the admin panel. Any Hugging Face id can be typed
 * in; the list is only a convenience. Transformers.js needs ONNX weights
 * (or a model it can convert) and a token-classification head.
 */
export const NER_MODEL_CATALOG: NerModelOption[] = [
  {
    id: 'Xenova/bert-base-NER',
    label: 'BERT base NER',
    language: 'English',
    note: 'Default. Small, fast, ONNX weights included.',
  },
  {
    id: 'Xenova/bert-base-multilingual-cased-ner-hrl',
    label: 'BERT multilingual NER (HRL)',
    language: 'Multilingual',
    note: 'Covers several languages with one model.',
  },
  {
    id: 'HooshvareLab/bert-fa-base-uncased-ner-peyma',
    label: 'Peyma Persian NER',
    language: 'Persian (fa)',
    note: 'HooshvareLab Persian BERT. Needs ONNX weights to run in-process.',
  },
  {
    id: 'dslim/bert-base-NER',
    label: 'dslim BERT base NER',
    language: 'English',
    note: 'Popular English NER checkpoint.',
  },
  {
    id: 'onnx-community/multilang-pii-ner-ONNX',
    label: 'Multilingual PII NER',
    language: 'Multilingual (en, de, fr, it)',
    note: 'xlm-roberta fine-tuned to detect PII directly. Large - set TRANSFORMERS_NER_DTYPE=q8.',
  },
  {
    id: 'onnx-community/nym-pii-multilingual-ONNX',
    label: 'Nym PII multilingual',
    language: 'Multilingual',
    note: 'ModernBERT PII model. Needs Transformers.js 4.2+.',
  },
  {
    id: 'onnx-community/bert-base-NER-ONNX',
    label: 'BERT base NER (ONNX)',
    language: 'English',
    note: 'ONNX-native English NER.',
  },
];

/**
 * Owns the active transformer NER model. The selection is persisted in the
 * settings table and applied to the recognizer immediately (and on boot).
 */
@Injectable()
export class NerModelService implements OnModuleInit {
  constructor(
    private readonly settings: SettingsRepository,
    private readonly transformers: TransformersNerRecognizer,
    private readonly finetuned: FinetunedModelsRepository,
    private readonly tenant: TenantService = new TenantService(),
  ) {}

  onModuleInit(): void {
    const stored = this.settings.get(NER_MODEL_SETTING);
    if (stored) this.transformers.setModel(stored);
  }

  get current(): string {
    return (
      this.settings.getScoped(NER_MODEL_SETTING, this.tenant.projectId) ??
      this.transformers.defaultModel
    );
  }

  get defaultModel(): string {
    return this.transformers.defaultModel;
  }

  get catalog(): NerModelOption[] {
    return [
      ...NER_MODEL_CATALOG,
      ...this.finetuned.findAll().map((model) => ({
        id: model.modelId,
        label: model.name,
        language: 'Fine-tuned',
        note: `Fine-tuned from ${model.baseModel}`,
      })),
    ];
  }

  update(model: string): string {
    this.settings.set(NER_MODEL_SETTING, model, this.tenant.projectId);
    return model;
  }

  reset(): string {
    this.settings.delete(NER_MODEL_SETTING, this.tenant.projectId);
    return this.current;
  }
}
