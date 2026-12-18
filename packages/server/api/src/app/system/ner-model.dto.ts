import { IsString, Matches } from 'class-validator';

export class UpdateNerModelDto {
  @IsString()
  @Matches(/^[\w.-]+\/[\w.-]+$/, {
    message: 'model must be a Hugging Face id such as "Xenova/bert-base-NER"',
  })
  model!: string;
}
