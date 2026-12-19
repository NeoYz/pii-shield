import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

export class ChatToolFunctionDto {
  @IsOptional()
  @IsString()
  name?: string;

  /** JSON string when sent by a client; tolerated as any JSON value. */
  @IsOptional()
  arguments?: unknown;
}

export class ChatToolCallDto {
  @IsOptional()
  @IsString()
  id?: string;

  @IsOptional()
  @IsString()
  type?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => ChatToolFunctionDto)
  function?: ChatToolFunctionDto;
}

export class ChatMessageDto {
  @IsIn(['system', 'developer', 'user', 'assistant', 'tool', 'function'])
  role!: 'system' | 'developer' | 'user' | 'assistant' | 'tool' | 'function';

  /** String or content-part array; traversed by the privacy pipeline. */
  @IsOptional()
  content?: unknown;

  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  tool_call_id?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ChatToolCallDto)
  tool_calls?: ChatToolCallDto[];

  @IsOptional()
  function_call?: unknown;

  @IsOptional()
  refusal?: unknown;
}

/** Subset of the OpenAI chat-completions request used by the gateway. */
export class ChatCompletionDto {
  @IsString()
  @IsNotEmpty()
  model!: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ChatMessageDto)
  messages!: ChatMessageDto[];

  @IsOptional()
  @IsBoolean()
  stream?: boolean;

  @IsOptional()
  @IsObject()
  stream_options?: Record<string, unknown>;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(2)
  temperature?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  top_p?: number;

  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(10)
  n?: number;

  @IsOptional()
  @IsNumber()
  @Min(1)
  max_tokens?: number;

  @IsOptional()
  @IsNumber()
  @Min(1)
  max_completion_tokens?: number;

  @IsOptional()
  stop?: unknown;

  @IsOptional()
  @IsNumber()
  presence_penalty?: number;

  @IsOptional()
  @IsNumber()
  frequency_penalty?: number;

  @IsOptional()
  @IsObject()
  logit_bias?: Record<string, number>;

  @IsOptional()
  @IsString()
  user?: string;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;

  @IsOptional()
  response_format?: unknown;

  @IsOptional()
  @IsNumber()
  seed?: number;

  @IsOptional()
  @IsArray()
  tools?: unknown[];

  @IsOptional()
  tool_choice?: unknown;

  @IsOptional()
  @IsBoolean()
  parallel_tool_calls?: boolean;

  @IsOptional()
  @IsArray()
  functions?: unknown[];

  @IsOptional()
  function_call?: unknown;
}
