import {
  BadGatewayException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { PiiEngine } from '@pii-shield/core';
import { RecognizerRegistryService } from '../recognizers/recognizer-registry.service';
import { AppsService } from '../apps/apps.service';
import { AppResponse } from '../apps/apps.dto';
import {
  AsyncConversation,
  AsyncSessionStore,
  MappingSnapshot,
} from '@pii-shield/sdk';
import { createConversationStore } from '@pii-shield/sdk';
import { StreamingDeanonymizer } from '@pii-shield/sdk';
import { createExactRestorer, mergeMappings } from '@pii-shield/core';
import { AnonymizeOptions, Strategy } from '@pii-shield/core';
import { TenantService } from '../projects/tenant.service';
import { BillingService, QuotaHold } from '../billing/billing.service';
import { PolicyService } from '../policy/policy.service';
import { EffectivePolicy } from '../policy/policy-engine';
import {
  destinationApproved,
  toolRestoreAllowed,
} from '../security/destination-policy';
import { mapStructured } from '../proxy/proxy.service';
import { ProviderRegistry, ResolvedProvider } from './provider-registry';
import {
  ChatCompletionDto,
  ChatMessageDto,
  ChatToolCallDto,
} from './gateway.dto';

interface ToolCall {
  id?: string;
  type?: string;
  function?: { name?: string; arguments?: unknown };
}

interface Message {
  role: string;
  content?: unknown;
  name?: string;
  tool_call_id?: string;
  tool_calls?: ToolCall[];
  function_call?: unknown;
  refusal?: unknown;
}

interface Choice {
  index?: number;
  message?: Message;
  delta?: { content?: string | null; [key: string]: unknown };
  finish_reason?: string | null;
}

export interface UpstreamResponse {
  id?: string;
  object?: string;
  created?: number;
  model?: string;
  choices?: Choice[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  [key: string]: unknown;
}

export interface SanitizedPayload {
  messages: Message[];
  tools?: unknown[];
}

/**
 * OpenAI-compatible privacy gateway.
 *
 * Every request field that can carry PII (system/developer/user/assistant/tool
 * messages, tool-call arguments in history, tool descriptions and parameter
 * schemas) is anonymized through the same conversation mapping before it is
 * sent upstream. Responses are restored with exact-token parsing; tool-call
 * arguments are only restored for allow-listed destinations.
 *
 * Streaming restores `delta.content` with a holdback restorer. Streamed tool
 * call arguments are deliberately left as placeholders (the host must not
 * execute them with real PII).
 */
@Injectable()
export class OpenAiGatewayService {
  private readonly logger = new Logger(OpenAiGatewayService.name);
  private readonly conversationStore: AsyncSessionStore;
  private readonly placeholderNamespace: string;
  private readonly conversationTtl: number;
  private readonly toolRestoreAllowlist: string[];
  private readonly tenant = new TenantService();
  private readonly maxRetries: number;
  private readonly timeoutMs: number;

  /** Injectable for tests. */
  fetchImpl: typeof fetch = fetch;
  sleepImpl: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms));

  constructor(
    private readonly engine: PiiEngine,
    private readonly registry: RecognizerRegistryService,
    private readonly apps: AppsService,
    private readonly providers: ProviderRegistry,
    config: ConfigService,
    private readonly billing?: BillingService,
    private readonly policies?: PolicyService,
  ) {
    const settings = createConversationStore(config);
    this.conversationStore = settings.store;
    this.placeholderNamespace = settings.namespace;
    this.conversationTtl = settings.ttl;
    this.toolRestoreAllowlist = (
      config.get<string>('TOOL_RESTORE_ALLOWLIST') ?? ''
    )
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
    this.maxRetries = nonNegativeInt(config.get<string>('LLM_MAX_RETRIES'), 2);
    this.timeoutMs = positiveInt(config.get<string>('LLM_TIMEOUT_MS'), 60_000);
  }

  listModels(): Array<{ id: string; object: 'model'; owned_by: string }> {
    return this.providers.listModels();
  }

  async chat(
    dto: ChatCompletionDto,
    appId?: string,
    conversationIdHeader?: string,
  ): Promise<UpstreamResponse> {
    const app = this.resolveApp(appId);
    const conversation = this.conversation(
      conversationId(dto, conversationIdHeader),
      appId,
    );
    const hold: QuotaHold | undefined = this.billing?.reserve({
      appId: appId ?? '',
      endpoint: '/v1/chat/completions',
      text: JSON.stringify(dto.messages),
    });
    try {
      const sanitized = await this.sanitize(dto, conversation, app);
      const resolved = this.providers.resolve(dto.model);
      const policy = this.policies?.effectiveForRequest({ appId });
      this.assertDestination(policy, resolved.provider.baseUrl);
      const response = await this.callUpstream(
        this.upstreamBody(dto, sanitized, resolved),
        resolved,
      );
      const payload = (await response.json()) as UpstreamResponse;
      const restored = await this.restoreResponse(
        conversation,
        payload,
        policy,
      );
      this.billing?.settle(hold, {
        appId: appId ?? '',
        endpoint: '/v1/chat/completions',
        provider: 'llm',
        text: JSON.stringify(dto.messages),
        outputText: JSON.stringify(restored.choices ?? []),
        inputTokens: payload.usage?.prompt_tokens,
        outputTokens: payload.usage?.completion_tokens,
      });
      return { ...restored, model: dto.model };
    } catch (cause) {
      this.billing?.release(hold);
      throw cause;
    }
  }

  /**
   * SSE chunks for `stream: true`. The controller pipes this into the HTTP
   * response, so backpressure and client disconnects propagate naturally.
   */
  async *streamChunks(
    dto: ChatCompletionDto,
    appId?: string,
    conversationIdHeader?: string,
  ): AsyncGenerator<string> {
    const app = this.resolveApp(appId);
    const conversation = this.conversation(
      conversationId(dto, conversationIdHeader),
      appId,
    );
    const hold: QuotaHold | undefined = this.billing?.reserve({
      appId: appId ?? '',
      endpoint: '/v1/chat/completions',
      text: JSON.stringify(dto.messages),
    });
    let settled = false;
    try {
      const sanitized = await this.sanitize(dto, conversation, app);
      const resolved = this.providers.resolve(dto.model);
      const policy = this.policies?.effectiveForRequest({ appId });
      this.assertDestination(policy, resolved.provider.baseUrl);
      const response = await this.callUpstream(
        this.upstreamBody(dto, sanitized, resolved),
        resolved,
      );
      const snapshot = await conversation.mappingSnapshot();
      const restorers = new Map<number, StreamingDeanonymizer>();
      const restorerFor = (index: number): StreamingDeanonymizer => {
        let restorer = restorers.get(index);
        if (!restorer) {
          restorer = new StreamingDeanonymizer(
            snapshot.entityMapping,
            undefined,
            snapshot.encryptMapping,
          );
          restorers.set(index, restorer);
        }
        return restorer;
      };

      const body = response.body;
      if (!body) throw new BadGatewayException('LLM returned an empty stream');
      const reader = body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let newline = buffer.indexOf('\n');
          while (newline >= 0) {
            const line = buffer.slice(0, newline).replace(/\r$/, '');
            buffer = buffer.slice(newline + 1);
            yield* this.handleSseLine(line, restorerFor);
            newline = buffer.indexOf('\n');
          }
        }
        if (buffer.trim())
          yield* this.handleSseLine(buffer.trim(), restorerFor);
        for (const [index, restorer] of restorers) {
          const tail = restorer.flush();
          if (tail) {
            yield `data: ${JSON.stringify({
              choices: [{ index, delta: { content: tail } }],
            })}\n\n`;
          }
        }
        yield 'data: [DONE]\n\n';
      } finally {
        reader.releaseLock();
      }
      this.billing?.settle(hold, {
        appId: appId ?? '',
        endpoint: '/v1/chat/completions',
        provider: 'llm',
        text: JSON.stringify(dto.messages),
      });
      settled = true;
    } finally {
      if (!settled) this.billing?.release(hold);
    }
  }

  private *handleSseLine(
    line: string,
    restorerFor: (index: number) => StreamingDeanonymizer,
  ): Generator<string> {
    if (!line) {
      yield '\n';
      return;
    }
    if (!line.startsWith('data:')) {
      yield `${line}\n`;
      return;
    }
    const data = line.slice(5).trim();
    if (data === '[DONE]') return; // emitted once, after the restorers flush
    try {
      const parsed = JSON.parse(data) as UpstreamResponse;
      for (const choice of parsed.choices ?? []) {
        if (typeof choice.delta?.content === 'string') {
          choice.delta.content = restorerFor(choice.index ?? 0).feed(
            choice.delta.content,
          );
        }
      }
      yield `data: ${JSON.stringify(parsed)}\n\n`;
    } catch {
      yield `${line}\n\n`;
    }
  }

  private async sanitize(
    dto: ChatCompletionDto,
    conversation: AsyncConversation,
    app: AppResponse | null,
  ): Promise<SanitizedPayload> {
    return conversation.withState(
      (anonymize) => ({
        messages: dto.messages.map((message) =>
          this.sanitizeMessage(message as Message, anonymize),
        ),
        tools: dto.tools ? this.sanitizeTools(dto.tools, anonymize) : undefined,
      }),
      this.optionsFor(app),
    );
  }

  private sanitizeMessage(
    message: Message,
    anonymize: (text: string) => string,
  ): Message {
    return {
      ...message,
      content: mapContent(message.content, anonymize),
      tool_calls: message.tool_calls?.map((call: ToolCall) => ({
        ...call,
        function: call.function
          ? {
              ...call.function,
              arguments:
                typeof call.function.arguments === 'string'
                  ? transformJsonString(call.function.arguments, anonymize)
                  : mapStructured(call.function.arguments, anonymize),
            }
          : call.function,
      })),
      function_call: message.function_call
        ? mapStructured(message.function_call, anonymize)
        : undefined,
      refusal:
        typeof message.refusal === 'string'
          ? anonymize(message.refusal)
          : message.refusal,
    };
  }

  /** Tool names are identifiers and stay intact; text and schemas are PII-processed. */
  private sanitizeTools(
    tools: unknown[],
    anonymize: (text: string) => string,
  ): unknown[] {
    return tools.map((tool) => {
      const record = asRecord(tool);
      const fn = record ? asRecord(record.function) : null;
      if (!record || !fn) return mapStructured(tool, anonymize);
      return {
        ...record,
        function: {
          ...fn,
          description:
            typeof fn.description === 'string'
              ? anonymize(fn.description)
              : fn.description,
          parameters: mapStructured(fn.parameters, anonymize),
        },
      };
    });
  }

  private upstreamBody(
    dto: ChatCompletionDto,
    sanitized: SanitizedPayload,
    resolved: ResolvedProvider,
  ): Record<string, unknown> {
    const body: Record<string, unknown> = {
      model: resolved.model,
      messages: sanitized.messages,
      stream: Boolean(dto.stream),
    };
    const passthrough: Array<keyof ChatCompletionDto> = [
      'temperature',
      'top_p',
      'n',
      'max_tokens',
      'max_completion_tokens',
      'stop',
      'presence_penalty',
      'frequency_penalty',
      'logit_bias',
      'response_format',
      'seed',
      'tool_choice',
      'parallel_tool_calls',
      'stream_options',
    ];
    for (const key of passthrough) {
      if (dto[key] !== undefined) body[key] = dto[key];
    }
    if (sanitized.tools?.length) body.tools = sanitized.tools;
    // `user` is deliberately not forwarded: it is an end-user identifier.
    return body;
  }

  private async callUpstream(
    body: Record<string, unknown>,
    resolved: ResolvedProvider,
  ): Promise<Response> {
    const attempts = this.maxRetries + 1;
    let lastError: unknown;
    for (let attempt = 0; attempt < attempts; attempt++) {
      this.providers.ensureAvailable(resolved.provider.id);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      timer.unref?.();
      try {
        const response = await this.fetchImpl(
          `${resolved.provider.baseUrl}/chat/completions`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(resolved.provider.apiKey
                ? { Authorization: `Bearer ${resolved.provider.apiKey}` }
                : {}),
            },
            body: JSON.stringify(body),
            signal: controller.signal,
          },
        );
        if (response.ok) {
          this.providers.recordSuccess(resolved.provider.id);
          return response;
        }
        if (response.status === 429 || response.status >= 500) {
          this.providers.recordFailure(resolved.provider.id);
          lastError = new BadGatewayException(
            `LLM endpoint returned ${response.status}`,
          );
          if (attempt < attempts - 1) {
            await this.sleepImpl(backoff(attempt));
            continue;
          }
          throw lastError;
        }
        throw new BadGatewayException(
          `LLM endpoint returned ${response.status}`,
        );
      } catch (cause) {
        if (cause instanceof BadGatewayException) throw cause;
        this.providers.recordFailure(resolved.provider.id);
        lastError = cause;
        if (attempt < attempts - 1) {
          await this.sleepImpl(backoff(attempt));
          continue;
        }
        throw new BadGatewayException(
          `LLM call failed: ${(cause as Error).message}`,
        );
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError instanceof Error
      ? new BadGatewayException(lastError.message)
      : new BadGatewayException('LLM call failed');
  }

  private async restoreResponse(
    conversation: AsyncConversation,
    payload: UpstreamResponse,
    policy?: EffectivePolicy,
  ): Promise<UpstreamResponse> {
    const snapshot = await conversation.mappingSnapshot();
    const restore = restorer(snapshot);
    return {
      ...payload,
      choices: (payload.choices ?? []).map((choice) => ({
        ...choice,
        message: choice.message
          ? {
              ...choice.message,
              content:
                typeof choice.message.content === 'string'
                  ? restore(choice.message.content)
                  : choice.message.content,
              refusal:
                typeof choice.message.refusal === 'string'
                  ? restore(choice.message.refusal)
                  : choice.message.refusal,
              tool_calls: choice.message.tool_calls?.map((call: ToolCall) => ({
                ...call,
                function: call.function
                  ? {
                      ...call.function,
                      arguments:
                        typeof call.function.arguments === 'string' &&
                        toolRestoreAllowed(
                          this.toolRestoreAllowlist,
                          policy?.toolDestinations,
                          call.function.name ?? '',
                        )
                          ? transformJsonString(
                              call.function.arguments,
                              restore,
                            )
                          : call.function.arguments,
                    }
                  : call.function,
              })),
            }
          : choice.message,
      })),
    };
  }

  private conversation(
    conversationId: string,
    appId?: string,
  ): AsyncConversation {
    const scopedId = JSON.stringify([
      this.tenant.projectId,
      appId ?? null,
      conversationId,
    ]);
    return new AsyncConversation(
      this.engine,
      scopedId,
      this.conversationStore,
      undefined,
      this.conversationTtl,
      this.placeholderNamespace,
    );
  }

  private isToolRestoreAllowed(
    toolName: string,
    policy?: EffectivePolicy,
  ): boolean {
    return toolRestoreAllowed(
      this.toolRestoreAllowlist,
      policy?.toolDestinations,
      toolName,
    );
  }

  private assertDestination(
    policy: EffectivePolicy | undefined,
    baseUrl: string,
  ): void {
    if (!destinationApproved(policy?.approvedDestinations, baseUrl)) {
      throw new ForbiddenException(
        'LLM provider destination is not approved by the active policy.',
      );
    }
  }

  private resolveApp(appId?: string): AppResponse | null {
    if (!appId) return null;
    return this.apps.find(appId);
  }

  private optionsFor(app: AppResponse | null): AnonymizeOptions {
    return {
      recognizers: this.registry.recognizersForCurrentProject(),
      allowList: app?.allowList ?? [],
      entityTypeAllowList: app?.entityTypeAllowList ?? [],
      entityKeywordAllowList: app?.entityKeywordAllowList ?? {},
      strategies: (app?.config ?? {}) as Record<string, Strategy>,
    };
  }
}

function conversationId(dto: ChatCompletionDto, header?: string): string {
  // Without a stable id, two anonymous requests must never share a mapping.
  return header?.trim() || dto.user?.trim() || randomUUID();
}

function restorer(snapshot: MappingSnapshot): (text: string) => string {
  return createExactRestorer(
    mergeMappings(snapshot.entityMapping, snapshot.encryptMapping),
  );
}

function mapContent(
  content: unknown,
  transform: (text: string) => string,
): unknown {
  if (typeof content === 'string') return transform(content);
  if (Array.isArray(content)) {
    return content.map((part) => {
      const record = asRecord(part);
      if (!record) return typeof part === 'string' ? transform(part) : part;
      return {
        ...record,
        ...(typeof record.text === 'string'
          ? { text: transform(record.text) }
          : {}),
        ...(record.image_url !== undefined
          ? { image_url: mapStructured(record.image_url, transform) }
          : {}),
      };
    });
  }
  return content;
}

function transformJsonString(
  raw: string,
  transform: (text: string) => string,
): string {
  try {
    return JSON.stringify(mapStructured(JSON.parse(raw), transform));
  } catch {
    return transform(raw);
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function backoff(attempt: number): number {
  return Math.min(250 * 2 ** attempt, 2_000);
}

function positiveInt(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function nonNegativeInt(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
}

export type { ChatMessageDto, ChatToolCallDto };
