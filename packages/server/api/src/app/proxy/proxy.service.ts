import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PiiEngine } from '@pii-shield/core';
import { AnonymizeOptions, Strategy } from '@pii-shield/core';
import { RecognizerRegistryService } from '../recognizers/recognizer-registry.service';
import { AppsService } from '../apps/apps.service';
import { AppResponse } from '../apps/apps.dto';
import { AsyncConversation, AsyncSessionStore } from '@pii-shield/sdk';
import { createConversationStore } from '@pii-shield/sdk';
import { TenantService } from '../projects/tenant.service';
import { AuditService } from '../audit/audit.service';
import { BillingService, QuotaHold } from '../billing/billing.service';
import { PolicyService } from '../policy/policy.service';
import { EffectivePolicy } from '../policy/policy-engine';
import { toolRestoreAllowed } from '../security/destination-policy';
import { TelemetryService } from '../telemetry/telemetry.service';
import {
  LlmGatewayService,
  LlmMessage,
  LlmToolCall,
} from './llm-gateway.service';

export interface ProxyChatResult {
  conversationId: string;
  anonymizedText: string;
  /** LLM output as returned (still contains placeholders). */
  rawContent: string;
  /** LLM output with placeholders restored for the end user. */
  content: string;
  /** Tool calls with arguments restored only for authorized destinations. */
  toolCalls: Array<{
    id?: string;
    name: string;
    arguments: unknown;
    argumentsRestored: boolean;
  }>;
}

/**
 * The "PII sandwich" gateway:
 *
 *   user text -> anonymize (stable per conversation) -> LLM
 *   LLM answer / tool calls -> restore -> host
 *   tool result -> anonymize into the same conversation -> LLM
 *
 * Conversation identity is scoped by tenant and application, state at rest is
 * encrypted, and tool-call arguments are only restored when the destination
 * is explicitly authorized. Tool responses are treated as untrusted data and
 * re-anonymized (including object keys and numeric identifiers) before they
 * go back to the model.
 *
 * Conversation storage is pluggable: PostgreSQL when
 * `CONVERSATION_DATABASE_URL`/`POSTGRES_URL` is configured (multi-instance),
 * otherwise SQLite or memory.
 */
@Injectable()
export class ProxyService implements OnModuleDestroy {
  private readonly logger = new Logger(ProxyService.name);
  private readonly conversationStore: AsyncSessionStore;
  private readonly toolRestoreAllowlist: string[];
  private readonly placeholderNamespace: string;
  private readonly conversationTtl: number;
  private readonly tenant = new TenantService();

  constructor(
    private readonly engine: PiiEngine,
    private readonly registry: RecognizerRegistryService,
    private readonly apps: AppsService,
    private readonly gateway: LlmGatewayService,
    config: ConfigService,
    private readonly audit?: AuditService,
    private readonly billing?: BillingService,
    private readonly telemetry?: TelemetryService,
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
  }

  async onModuleDestroy(): Promise<void> {
    await this.conversationStore.close?.();
  }

  async chat(input: {
    conversationId: string;
    text: string;
    appId?: string;
    system?: string;
  }): Promise<ProxyChatResult> {
    const app = this.resolveApp(input.appId);
    const options = this.optionsFor(app);
    const policy = this.policies?.effectiveForRequest({ appId: input.appId });
    const conversation = this.conversation(input.conversationId, input.appId);

    const hold: QuotaHold | undefined = this.billing?.reserve({
      appId: input.appId ?? '',
      endpoint: '/proxy/chat',
      text: input.text,
    });
    try {
      const anonymized = await conversation.anonymize(input.text, options);
      const system = input.system
        ? (await conversation.anonymize(input.system, options)).anonymizedText
        : undefined;

      const messages: LlmMessage[] = [
        ...(system ? [{ role: 'system' as const, content: system }] : []),
        { role: 'user', content: anonymized.anonymizedText },
      ];
      const llmStarted = performance.now();
      const llm = await this.gateway.chat(messages);
      this.telemetry?.recordDetector('llm', performance.now() - llmStarted);
      const usage = this.billing?.settle(hold, {
        appId: input.appId ?? '',
        endpoint: '/proxy/chat',
        provider: 'llm',
        text: input.text,
        outputText: llm.content,
      });
      if (usage) {
        this.telemetry?.recordTokenUsage(
          '/proxy/chat',
          usage.inputTokens,
          usage.outputTokens,
          'llm',
        );
      }

      const toolCalls = await Promise.all(
        llm.toolCalls.map(async (call: LlmToolCall) => {
          const allowed = this.isToolRestoreAllowed(call.name, policy);
          this.audit?.record(
            allowed
              ? 'TOOL_ARGUMENTS_RESTORED'
              : 'TOOL_ARGUMENTS_RESTORE_DENIED',
            input.appId ?? 'gateway',
            call.name,
            { allowed, conversation: input.conversationId },
            'proxy',
          );
          return {
            id: call.id,
            name: call.name,
            arguments: allowed
              ? await this.restoreArguments(conversation, call.arguments)
              : this.parseArguments(call.arguments),
            argumentsRestored: allowed,
          };
        }),
      );

      return {
        conversationId: input.conversationId,
        anonymizedText: anonymized.anonymizedText,
        rawContent: llm.content,
        content: await conversation.deanonymize(llm.content),
        toolCalls,
      };
    } catch (cause) {
      this.billing?.release(hold);
      throw cause;
    }
  }

  /** Anonymize a tool result into the same conversation before it goes back to the LLM. */
  async toolResult(input: {
    conversationId: string;
    result: unknown;
    appId?: string;
    toolName?: string;
  }): Promise<{ conversationId: string; anonymized: unknown }> {
    const app = this.resolveApp(input.appId);
    const options = this.optionsFor(app);
    const conversation = this.conversation(input.conversationId, input.appId);

    const hold: QuotaHold | undefined = this.billing?.reserve({
      appId: input.appId ?? '',
      endpoint: '/proxy/tool-result',
      text: JSON.stringify(input.result ?? ''),
    });
    try {
      const anonymized = await conversation.withState(
        (anonymize) =>
          mapStructured(
            input.result,
            (text) => (text.trim() ? anonymize(text) : text),
            { keys: true },
          ),
        options,
      );
      const usage = this.billing?.settle(hold, {
        appId: input.appId ?? '',
        endpoint: '/proxy/tool-result',
        provider: 'pii-engine',
        text: JSON.stringify(input.result ?? ''),
        outputText: JSON.stringify(anonymized ?? ''),
      });
      if (usage) {
        this.telemetry?.recordTokenUsage(
          '/proxy/tool-result',
          usage.inputTokens,
          usage.outputTokens,
          'pii-engine',
        );
      }

      return { conversationId: input.conversationId, anonymized };
    } catch (cause) {
      this.billing?.release(hold);
      throw cause;
    }
  }

  private conversation(
    conversationId: string,
    appId?: string,
  ): AsyncConversation {
    // Tenant + application scoping prevents cross-conversation restoration.
    // JSON keeps the parts unambiguous without NUL bytes (PostgreSQL TEXT
    // rejects 0x00).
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

  private parseArguments(raw: string): unknown {
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return raw;
    }
  }

  private async restoreArguments(
    conversation: AsyncConversation,
    raw: string,
  ): Promise<unknown> {
    const parsed = this.parseArguments(raw);
    const mappings = await conversation.mappingSnapshot();
    return mapStructured(parsed, (text) =>
      this.engine.deanonymize(
        text,
        mappings.entityMapping,
        undefined,
        mappings.encryptMapping,
      ),
    );
  }

  private resolveApp(appId?: string): AppResponse | null {
    if (!appId) return null;
    const app = this.apps.find(appId);
    if (!app) throw new NotFoundException(`Application '${appId}' not found.`);
    return app;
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

/**
 * Schema-aware traversal: strings are transformed, numbers are evaluated as
 * text (a numeric national id or phone number is still PII), and object keys
 * can be transformed too. Returns the original value when nothing changed.
 */
export function mapStructured(
  value: unknown,
  transform: (text: string) => string,
  options: { keys?: boolean } = {},
): unknown {
  if (typeof value === 'string') return transform(value);
  if (typeof value === 'number' || typeof value === 'bigint') {
    const text = String(value);
    const output = transform(text);
    if (output === text) return value;
    return typeof value === 'number' && /^-?\d+(?:\.\d+)?$/.test(output)
      ? Number(output)
      : output;
  }
  if (Array.isArray(value)) {
    return value.map((item) => mapStructured(item, transform, options));
  }
  if (value && typeof value === 'object') {
    const entries: Array<[string, unknown]> = [];
    const used = new Set<string>();
    for (const [key, item] of Object.entries(value)) {
      let outputKey = options.keys ? transform(key) : key;
      if (outputKey !== key) {
        let suffix = 1;
        const base = outputKey;
        while (used.has(outputKey)) {
          outputKey = `${base}~${suffix++}`;
        }
      }
      used.add(outputKey);
      entries.push([outputKey, mapStructured(item, transform, options)]);
    }
    return Object.fromEntries(entries);
  }
  return value;
}

/** Legacy export kept for SDK compatibility. */
export function mapStrings(
  value: unknown,
  transform: (text: string) => string,
): unknown {
  return mapStructured(value, transform);
}
