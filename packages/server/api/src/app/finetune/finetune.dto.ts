import {
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateFinetuneJobDto {
  /** Base checkpoint, e.g. "HooshvareLab/bert-fa-base-uncased-ner-peyma". */
  @IsString()
  @Matches(/^[\w.-]+(\/[\w.-]+)?$/, {
    message: 'baseModel must be a Hugging Face model id',
  })
  baseModel!: string;

  /** Name of the produced model (also the local folder name). */
  @IsString()
  @Matches(/^[\w.-]+$/, {
    message:
      'outputName may only contain letters, digits, dot, dash and underscore',
  })
  outputName!: string;

  /** JSONL: one {"text": "...", "entities": [{entityType, start, end}]} per line. */
  @IsString()
  @MaxLength(2_000_000)
  dataset!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  epochs?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(128)
  batchSize?: number;

  @IsOptional()
  @IsNumber()
  @Min(1e-6)
  @Max(1)
  learningRate?: number;

  @IsOptional()
  @IsInt()
  @Min(16)
  @Max(512)
  maxLength?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(64)
  gradientAccumulation?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(0.5)
  warmupRatio?: number;

  @IsOptional()
  @IsBoolean()
  fp16?: boolean;

  @IsOptional()
  @IsBoolean()
  useLora?: boolean;
}
