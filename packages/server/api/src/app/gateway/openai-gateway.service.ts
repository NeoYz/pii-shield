import {
  BadGatewayException,
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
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
import { RecognizerResult } from '@pii-shield/core';
import { TenantService } from '../projects/tenant.service';
import {
  ConversationAccess,
  conversationStorageKey,
} from '../security/ownership';
import { BillingService, QuotaHold } from '../billing/billing.service';
import { PolicyService } from '../policy/policy.service';
import { EffectivePolicy, mergePolicyLayers } from '../policy/policy-engine';
import {
  assertDetectionCoverage,
  requestedNerBackends,
  assertPolicyActions,
  buildPrivacyOptions,
  collectJsonStrings,
  collectTransformStrings,
} from '../policy/privacy-pipeline';
import { NerCoordinator } from '../pii/recognizers/ner-coordinator';
import { NerModelService } from '../pii/ner-model.service';
import { EgressPolicy } from '../security/egress-policy';
import { destinationApproved } from '../security/destination-policy';
import {
  placeholderEntityType,
  ToolDisclosurePolicy,
} from '../security/tool-registry';
import { Principal } from '../auth/principal';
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

interface StreamContext {
  id: string;
  created: number;
  model: string;
  sawDone: boolean;
  malformed: number;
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
  metadata?: Record<string, unknown>;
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
  private readonly toolPolicy: ToolDisclosurePolicy;
  private readonly tenant = new TenantService();
  private readonly maxRetries: number;
  private readonly timeoutMs: number;
  private readonly requireStreamDone: boolean;
  private readonly egress: EgressPolicy;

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
    private readonly ner?: NerCoordinator,
    private readonly nerModels?: NerModelService,
  ) {
    const settings = createConversationStore(config);
    this.conversationStore = settings.store;
    this.placeholderNamespace = settings.namespace;
    this.conversationTtl = settings.ttl;
    this.toolPolicy = ToolDisclosurePolicy.fromConfig(config);
    this.maxRetries = nonNegativeInt(config.get<string>('LLM_MAX_RETRIES'), 2);
    this.timeoutMs = positiveInt(config.get<string>('LLM_TIMEOUT_MS'), 60_000);
    this.requireStreamDone =
      (config.get<string>('GATEWAY_REQUIRE_STREAM_DONE') ?? 'false') === 'true';
    this.egress = EgressPolicy.fromConfig(config);
  }

  /** Model catalog visible to one application (lifecycle enforced). */
  listModelsFor(appId?: string): Array<{
    id: string;
    object: 'model';
    created: number;
    owned_by: string;
  }> {
    const app = appId ? this.apps.find(appId) : null;
    return this.listModels(app);
  }

  listModels(app?: AppResponse | null): Array<{
    id: string;
    object: 'model';
    created: number;
    owned_by: string;
  }> {
    const models = this.providers
      .listModels()
      .map((model) => ({ created: 0, ...model }));
    if (!app) return models;
    const visible = new Set(
      this.apps.visibleModels(
        app,
        models.map((model) => model.id),
      ),
    );
    return models.filter((model) => visible.has(model.id));
  }

  async chat(
    dto: ChatCompletionDto,
    appId?: string,
    conversationIdHeader?: string,
    access: ConversationAccess = { ownerId: 'anonymous', shared: false },
    principal?: Principal,
  ): Promise<UpstreamResponse> {
    this.assertSupportedParameters(dto);
    const app = this.resolveApp(appId);
    this.apps.assertRequestAllowed(app, {
      model: dto.model,
      stream: dto.stream,
      maxTokens: dto.max_completion_tokens ?? dto.max_tokens,
      structuredOutput: dto.response_format !== undefined,
      toolCalling: dto.tools !== undefined || dto.tool_choice !== undefined,
    });
    const conversation = this.conversation(
      conversationId(dto, conversationIdHeader),
      appId,
      access,
    );
    const hold: QuotaHold | undefined = this.billing?.reserve({
      appId: appId ?? '',
      endpoint: '/v1/chat/completions',
      text: JSON.stringify(dto.messages),
    });
    try {
      const policy =
        this.policies?.effectiveForRequest({ appId }) ?? mergePolicyLayers([]);
      const sanitized = await this.sanitize(dto, conversation, app, policy);
      const resolved = this.providers.resolve(dto.model);
      this.assertDestination(policy, resolved.provider.baseUrl);
      const response = await this.callUpstream(
        this.upstreamBody(
          dto,
          sanitized,
          resolved,
          this.apps.outputTokenCap(app),
        ),
        resolved,
        undefined,
        this.apps.requestTimeout(app, this.timeoutMs),
      );
      const payload = (await response.json()) as UpstreamResponse;
      const restored = await this.restoreResponse(
        conversation,
        payload,
        policy,
        appId,
        principal,
        app?.settings.restoreEnabled !== false,
      );
      const normalized = normalizeCompletion(restored, dto.model);
      this.billing?.settle(hold, {
        appId: appId ?? '',
        endpoint: '/v1/chat/completions',
        provider: 'llm',
        text: JSON.stringify(dto.messages),
        outputText: JSON.stringify(restored.choices ?? []),
        inputTokens: payload.usage?.prompt_tokens,
        outputTokens: payload.usage?.completion_tokens,
      });
      return normalized;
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
    access: ConversationAccess = { ownerId: 'anonymous', shared: false },
    principal?: Principal,
    clientSignal?: AbortSignal,
  ): AsyncGenerator<string> {
    this.assertSupportedParameters(dto);
    const app = this.resolveApp(appId);
    this.apps.assertRequestAllowed(app, {
      model: dto.model,
      stream: true,
      maxTokens: dto.max_completion_tokens ?? dto.max_tokens,
      structuredOutput: dto.response_format !== undefined,
      toolCalling: dto.tools !== undefined || dto.tool_choice !== undefined,
    });
    const conversation = this.conversation(
      conversationId(dto, conversationIdHeader),
      appId,
      access,
    );
    const hold: QuotaHold | undefined = this.billing?.reserve({
      appId: appId ?? '',
      endpoint: '/v1/chat/completions',
      text: JSON.stringify(dto.messages),
    });
    let settled = false;
    const upstreamAbort = new AbortController();
    if (clientSignal) {
      if (clientSignal.aborted) upstreamAbort.abort();
      else {
        clientSignal.addEventListener('abort', () => upstreamAbort.abort(), {
          once: true,
        });
      }
    }
    try {
      const policy =
        this.policies?.effectiveForRequest({ appId }) ?? mergePolicyLayers([]);
      const sanitized = await this.sanitize(dto, conversation, app, policy);
      const resolved = this.providers.resolve(dto.model);
      this.assertDestination(policy, resolved.provider.baseUrl);
      const response = await this.callUpstream(
        this.upstreamBody(
          dto,
          sanitized,
          resolved,
          this.apps.outputTokenCap(app),
        ),
        resolved,
        upstreamAbort.signal,
        this.apps.requestTimeout(app, this.timeoutMs),
      );
      const snapshot = await conversation.mappingSnapshot();
      const jsonEscape = isJsonResponseFormat(dto.response_format);
      const restorers = new Map<number, StreamingDeanonymizer>();
      const restorerFor = (index: number): StreamingDeanonymizer => {
        let restorer = restorers.get(index);
        if (!restorer) {
          restorer = new StreamingDeanonymizer(
            snapshot.entityMapping,
            undefined,
            snapshot.encryptMapping,
            { jsonEscape },
          );
          restorers.set(index, restorer);
        }
        return restorer;
      };

      const body = response.body;
      if (!body) throw new BadGatewayException('LLM returned an empty stream');
      const reader = body.getReader();
      const decoder = new TextDecoder();
      const context: StreamContext = {
        id: `chatcmpl-${randomUUID()}`,
        created: Math.floor(Date.now() / 1000),
        model: dto.model,
        sawDone: false,
        malformed: 0,
      };
      let buffer = '';
      try {
        while (true) {
          if (clientSignal?.aborted) {
            throw new BadGatewayException('Upstream request was cancelled.');
          }
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let newline = buffer.indexOf('\n');
          while (newline >= 0) {
            const line = buffer.slice(0, newline).replace(/\r$/, '');
            buffer = buffer.slice(newline + 1);
            yield* this.handleSseLine(line, restorerFor, context);
            newline = buffer.indexOf('\n');
          }
        }
        if (buffer.trim()) {
          yield* this.handleSseLine(buffer.trim(), restorerFor, context);
        }
        for (const [index, restorer] of restorers) {
          const tail = restorer.flush();
          if (tail) {
            yield `data: ${JSON.stringify({
              id: context.id,
              object: 'chat.completion.chunk',
              created: context.created,
              model: context.model,
              choices: [
                { index, delta: { content: tail }, finish_reason: null },
              ],
            })}\n\n`;
          }
        }
        if (context.malformed > 0) {
          throw new BadGatewayException(
            'Upstream stream contained malformed data events',
          );
        }
        if (this.requireStreamDone && !context.sawDone) {
          throw new BadGatewayException(
            'Upstream stream ended before the [DONE] event',
          );
        }
        yield 'data: [DONE]\n\n';
      } finally {
        // Client cancellation or an upstream error must stop the upstream
        // request, not leave it running in the background.
        upstreamAbort.abort();
        await reader.cancel().catch(() => undefined);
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
    context: StreamContext,
  ): Generator<string> {
    if (!line) {
      yield '\n';
      return;
    }
    if (!line.startsWith('data:')) {
      // SSE comments / event names are protocol metadata, never model text.
      yield `${line}\n`;
      return;
    }
    const data = line.slice(5).trim();
    if (data === '[DONE]') {
      context.sawDone = true;
      return; // emitted once, after the restorers flush
    }
    let parsed: UpstreamResponse;
    try {
      parsed = JSON.parse(data) as UpstreamResponse;
    } catch {
      // Never forward an unparsed payload: it bypasses restoration and could
      // carry raw model output. The stream fails after the current chunk.
      context.malformed += 1;
      this.logger.warn('Discarding a malformed upstream SSE data event.');
      return;
    }
    const chunk = normalizeChunk(parsed, context);
    for (const choice of chunk.choices ?? []) {
      if (typeof choice.delta?.content === 'string') {
        choice.delta.content = restorerFor(choice.index ?? 0).feed(
          choice.delta.content,
        );
      }
    }
    yield `data: ${JSON.stringify(chunk)}\n\n`;
  }

  private async sanitize(
    dto: ChatCompletionDto,
    conversation: AsyncConversation,
    app: AppResponse | null,
    policy: EffectivePolicy,
  ): Promise<SanitizedPayload> {
    const options = buildPrivacyOptions({
      app,
      policy,
      recognizers: this.registry.recognizersForCurrentProject(),
      baseRecognizers: this.engine.recognizers,
      baseScoreThreshold: this.engine.defaultScoreThreshold,
    });
    const nerResults = await this.runNer(dto, app, policy);
    return conversation.withStateDetailed((anonymize, entities) => {
      const transform = (text: string): string => {
        const ner = nerResults.get(text);
        return anonymize(
          text,
          ner?.length ? { additionalResults: ner } : undefined,
        );
      };
      const payload: SanitizedPayload = {
        messages: dto.messages.map((message) =>
          this.sanitizeMessage(message as Message, transform),
        ),
        tools: dto.tools ? this.sanitizeTools(dto.tools, transform) : undefined,
        metadata: dto.metadata
          ? (mapStructured(dto.metadata, transform) as Record<string, unknown>)
          : undefined,
      };
      // Block/quarantine before the conversation state is persisted and
      // before anything is sent upstream.
      assertPolicyActions(policy, entities);
      return payload;
    }, options);
  }

  /**
   * Run the same async NER backends as the REST path over every string that
   * will be anonymized. Failures are counted and checked against the policy's
   * required coverage; strict backends already throw in the coordinator.
   */
  private async runNer(
    dto: ChatCompletionDto,
    app: AppResponse | null,
    policy: EffectivePolicy,
  ): Promise<Map<string, RecognizerResult[]>> {
    const results = new Map<string, RecognizerResult[]>();
    const { requested, enabled } = requestedNerBackends(
      app,
      this.ner?.backends ?? [],
    );
    if (!enabled) {
      // No async NER will run; a mandatory-coverage policy must fail closed
      // instead of silently degrading to regex-only detection.
      assertDetectionCoverage(policy, requested, 0);
      return results;
    }
    if (!this.ner) {
      // Without a coordinator no NER can run. A request that asks for NER
      // backends must fail closed instead of silently running regex-only.
      if (requested.length) {
        throw new ServiceUnavailableException(
          'NER backends were requested but no NER coordinator is configured.',
        );
      }
      return results;
    }
    let failures = 0;
    for (const text of new Set(this.collectTexts(dto))) {
      if (!text.trim()) continue;
      const report = await this.ner.analyzeDetailed(
        text,
        requested,
        this.nerModels?.current,
      );
      failures += report.failures.length;
      if (report.results.length) results.set(text, report.results);
    }
    assertDetectionCoverage(policy, requested, failures);
    return results;
  }

  private collectTexts(dto: ChatCompletionDto): string[] {
    const texts: string[] = [];
    for (const raw of dto.messages) {
      const message = raw as Message;
      if (typeof message.content === 'string') {
        texts.push(
          ...(message.role === 'tool'
            ? collectJsonStrings(message.content)
            : [message.content]),
        );
      } else if (Array.isArray(message.content)) {
        for (const part of message.content) {
          if (typeof part === 'string') texts.push(part);
          else if (part && typeof part === 'object') {
            const record = part as Record<string, unknown>;
            if (typeof record.text === 'string') texts.push(record.text);
            if (record.image_url !== undefined) {
              texts.push(...collectTransformStrings(record.image_url));
            }
          }
        }
      }
      for (const call of message.tool_calls ?? []) {
        const args = call.function?.arguments;
        if (typeof args === 'string') texts.push(...collectJsonStrings(args));
        else if (args !== undefined) {
          texts.push(...collectTransformStrings(args));
        }
      }
      if (message.function_call !== undefined) {
        texts.push(...collectTransformStrings(message.function_call));
      }
      if (typeof message.refusal === 'string') texts.push(message.refusal);
    }
    for (const tool of dto.tools ?? []) {
      const record = asRecord(tool);
      const fn = record ? asRecord(record.function) : null;
      if (!record || !fn) {
        texts.push(...collectTransformStrings(tool));
        continue;
      }
      if (typeof fn.description === 'string') texts.push(fn.description);
      texts.push(...collectTransformStrings(fn.parameters));
    }
    if (dto.metadata) texts.push(...collectTransformStrings(dto.metadata));
    return texts;
  }

  private sanitizeMessage(
    message: Message,
    anonymize: (text: string) => string,
  ): Message {
    return {
      ...message,
      content: mapContent(
        message.content,
        anonymize,
        // Tool outputs are frequently JSON: parse them so embedded values are
        // detected per leaf instead of as one opaque string.
        message.role === 'tool',
      ),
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
    outputCap?: number,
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
    if (outputCap !== undefined) {
      if (
        body.max_tokens === undefined &&
        body.max_completion_tokens === undefined
      ) {
        body.max_tokens = outputCap;
      }
    }
    if (sanitized.tools?.length) body.tools = sanitized.tools;
    if (sanitized.metadata) body.metadata = sanitized.metadata;
    // `user` is deliberately not forwarded: it is an end-user identifier.
    return body;
  }

  private async callUpstream(
    body: Record<string, unknown>,
    resolved: ResolvedProvider,
    externalSignal?: AbortSignal,
    timeoutMs: number = this.timeoutMs,
  ): Promise<Response> {
    const attempts = this.maxRetries + 1;
    let lastError: unknown;
    const target = `${resolved.provider.baseUrl}/chat/completions`;
    try {
      await this.egress.assertDestination(target);
    } catch (cause) {
      throw new ForbiddenException((cause as Error).message);
    }
    for (let attempt = 0; attempt < attempts; attempt++) {
      this.providers.ensureAvailable(resolved.provider.id);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      timer.unref?.();
      try {
        const response = await this.fetchImpl(target, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(resolved.provider.apiKey
              ? { Authorization: `Bearer ${resolved.provider.apiKey}` }
              : {}),
          },
          body: JSON.stringify(body),
          signal: externalSignal
            ? AbortSignal.any([controller.signal, externalSignal])
            : controller.signal,
          // Redirects could point at a denied destination.
          redirect: 'error',
        });
        if (response.ok) {
          this.providers.recordSuccess(resolved.provider.id);
          return response;
        }
        if (response.status === 429 || response.status >= 500) {
          this.providers.recordFailure(resolved.provider.id);
          lastError =
            response.status === 429
              ? new HttpException(
                  'Upstream model provider rate limit exceeded.',
                  429,
                )
              : new BadGatewayException(
                  `LLM endpoint returned ${response.status}`,
                );
          if (attempt < attempts - 1) {
            await this.sleepImpl(backoff(attempt));
            continue;
          }
          throw lastError;
        }
        if (response.status === 404) {
          throw new NotFoundException(
            'The upstream model or endpoint was not found.',
          );
        }
        if (response.status === 400) {
          throw new BadRequestException(
            'The upstream model provider rejected the request.',
          );
        }
        throw new BadGatewayException(
          `LLM endpoint returned ${response.status}`,
        );
      } catch (cause) {
        if (cause instanceof HttpException) {
          throw cause;
        }
        if (externalSignal?.aborted) {
          // Client went away: no retry, no new upstream request.
          throw new BadGatewayException('Upstream request was cancelled.');
        }
        this.providers.recordFailure(resolved.provider.id);
        lastError = cause;
        if (attempt < attempts - 1) {
          await this.sleepImpl(backoff(attempt));
          continue;
        }
        if ((cause as Error)?.name === 'AbortError') {
          throw new BadGatewayException('LLM call timed out.');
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
    appId?: string,
    principal?: Principal,
    allowRestoration = true,
  ): Promise<UpstreamResponse> {
    if (!allowRestoration) return payload;
    const snapshot = await conversation.mappingSnapshot();
    const restore = restorer(snapshot);
    const restoreContent = (text: string): string =>
      restoreStructured(text, restore);
    return {
      ...payload,
      choices: (payload.choices ?? []).map((choice) => ({
        ...choice,
        message: choice.message
          ? {
              ...choice.message,
              content:
                typeof choice.message.content === 'string'
                  ? restoreContent(choice.message.content)
                  : choice.message.content,
              refusal:
                typeof choice.message.refusal === 'string'
                  ? restore(choice.message.refusal)
                  : choice.message.refusal,
              tool_calls: choice.message.tool_calls?.map((call: ToolCall) => {
                const decision = this.toolPolicy.evaluate({
                  toolName: call.function?.name ?? '',
                  appId,
                  principal,
                  arguments: call.function?.arguments,
                  policyToolDestinations: policy?.toolDestinations,
                });
                if (
                  !decision.allowed ||
                  typeof call.function?.arguments !== 'string'
                ) {
                  return call;
                }
                const restoredArgs = this.toolPolicy.restore(
                  call.function.arguments,
                  decision,
                  (token, entityType) => {
                    if (placeholderEntityType(token) !== entityType) {
                      return null;
                    }
                    const output = restore(token);
                    return output === token ? null : output;
                  },
                );
                return {
                  ...call,
                  function: {
                    ...call.function,
                    arguments: JSON.stringify(restoredArgs),
                  },
                };
              }),
            }
          : choice.message,
      })),
    };
  }

  private conversation(
    conversationId: string,
    appId: string | undefined,
    access: ConversationAccess,
  ): AsyncConversation {
    const scopedId = conversationStorageKey({
      projectId: this.tenant.projectId,
      appId,
      access,
      conversationId,
    });
    return new AsyncConversation(
      this.engine,
      scopedId,
      this.conversationStore,
      undefined,
      this.conversationTtl,
      this.placeholderNamespace,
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

  /**
   * Reject parameters that would materially change semantics but are not
   * implemented (never silently ignore them).
   */
  private assertSupportedParameters(dto: ChatCompletionDto): void {
    if (dto.functions !== undefined || dto.function_call !== undefined) {
      throw new BadRequestException(
        'Legacy functions/function_call are not supported; use tools/tool_choice.',
      );
    }
  }

  private resolveApp(appId?: string): AppResponse | null {
    if (!appId) return null;
    return this.apps.find(appId);
  }
}

/** Fill the fields an OpenAI SDK requires, without inventing content. */
export function normalizeCompletion(
  payload: UpstreamResponse,
  requestedModel: string,
): UpstreamResponse {
  const created =
    typeof payload.created === 'number'
      ? payload.created
      : Math.floor(Date.now() / 1000);
  return {
    ...payload,
    id: payload.id || `chatcmpl-${randomUUID()}`,
    object: payload.object || 'chat.completion',
    created,
    model: requestedModel,
    choices: (payload.choices ?? []).map((choice, index) => ({
      ...choice,
      index: choice.index ?? index,
      finish_reason: choice.finish_reason ?? 'stop',
      message: choice.message
        ? { ...choice.message, role: choice.message.role ?? 'assistant' }
        : { role: 'assistant', content: null },
    })),
  };
}

function normalizeChunk(
  payload: UpstreamResponse,
  context: StreamContext,
): UpstreamResponse {
  return {
    ...payload,
    id: payload.id || context.id,
    object: payload.object || 'chat.completion.chunk',
    created: payload.created ?? context.created,
    model: payload.model || context.model,
    choices: (payload.choices ?? []).map((choice, index) => ({
      ...choice,
      index: choice.index ?? index,
      delta: choice.delta ?? {},
      finish_reason: choice.finish_reason ?? null,
    })),
  };
}

/** True when the caller asked for a JSON object/schema response. */
export function isJsonResponseFormat(format: unknown): boolean {
  if (typeof format === 'string') return format === 'json_object';
  const record = asRecord(format);
  return record?.type === 'json_object' || record?.type === 'json_schema';
}

/**
 * Restore a completion body that may be JSON: parse, restore string leaves,
 * re-serialize. This keeps the document valid when PII contains quotes or
 * newlines; non-JSON text falls back to exact-token restoration.
 */
export function restoreStructured(
  text: string,
  restore: (text: string) => string,
): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('['))
    return restore(text);
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return JSON.stringify(mapStructured(parsed, restore));
  } catch {
    return restore(text);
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
  structuredJson = false,
): unknown {
  if (typeof content === 'string') {
    return structuredJson
      ? transformJsonString(content, transform)
      : transform(content);
  }
  if (Array.isArray(content)) {
    return content.map((part) => {
      const record = asRecord(part);
      if (!record) return typeof part === 'string' ? transform(part) : part;
      if (record.type === 'input_audio' || record.type === 'file') {
        throw new BadRequestException(
          `Content part '${String(record.type)}' is not supported by the privacy gateway.`,
        );
      }
      if (record.image_url !== undefined) {
        const image = asRecord(record.image_url);
        const url = typeof image?.url === 'string' ? image.url : '';
        if (url.startsWith('data:')) {
          throw new BadRequestException(
            'Inline (data:) attachments cannot be inspected; send a URL instead.',
          );
        }
      }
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
