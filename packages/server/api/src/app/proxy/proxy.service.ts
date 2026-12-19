import {
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PiiEngine } from '@pii-shield/core';
import { AnonymizeOptions } from '@pii-shield/core';
import { RecognizerRegistryService } from '../recognizers/recognizer-registry.service';
import { AppsService } from '../apps/apps.service';
import { AppResponse } from '../apps/apps.dto';
import { AsyncConversation, AsyncSessionStore } from '@pii-shield/sdk';
import { createConversationStore } from '@pii-shield/sdk';
import { TenantService } from '../projects/tenant.service';
import { AuditService } from '../audit/audit.service';
import { BillingService, QuotaHold } from '../billing/billing.service';
import { PolicyService } from '../policy/policy.service';
import { EffectivePolicy, mergePolicyLayers } from '../policy/policy-engine';
import {
  assertDetectionCoverage,
  requestedNerBackends,
  assertPolicyActions,
  buildPrivacyOptions,
  collectTransformStrings,
} from '../policy/privacy-pipeline';
import { NerCoordinator } from '../pii/recognizers/ner-coordinator';
import { NerModelService } from '../pii/ner-model.service';
import { RecognizerResult } from '@pii-shield/core';
import { Principal } from '../auth/principal';
import {
  placeholderEntityType,
  ToolDisclosureDecision,
  ToolDisclosurePolicy,
} from '../security/tool-registry';
import { TelemetryService } from '../telemetry/telemetry.service';
import {
  ConversationAccess,
  conversationStorageKey,
} from '../security/ownership';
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
  private readonly toolPolicy: ToolDisclosurePolicy;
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
    private readonly ner?: NerCoordinator,
    private readonly nerModels?: NerModelService,
  ) {
    const settings = createConversationStore(config);
    this.conversationStore = settings.store;
    this.placeholderNamespace = settings.namespace;
    this.conversationTtl = settings.ttl;

    this.toolPolicy = ToolDisclosurePolicy.fromConfig(config);
  }

  async onModuleDestroy(): Promise<void> {
    await this.conversationStore.close?.();
  }

  async chat(input: {
    conversationId: string;
    text: string;
    appId?: string;
    system?: string;
    /** Owner/shared scope computed by the controller from the principal. */
    access?: ConversationAccess;
    /** Authenticated caller, used for tool disclosure decisions. */
    principal?: Principal;
  }): Promise<ProxyChatResult> {
    const app = this.resolveApp(input.appId);
    const policy =
      this.policies?.effectiveForRequest({ appId: input.appId }) ??
      mergePolicyLayers([]);
    const options = this.optionsFor(app, policy);
    const conversation = this.conversation(
      input.conversationId,
      input.appId,
      input.access ?? { ownerId: 'anonymous', shared: false },
    );

    const hold: QuotaHold | undefined = this.billing?.reserve({
      appId: input.appId ?? '',
      endpoint: '/proxy/chat',
      text: input.text,
    });
    try {
      const nerText = await this.runNer(input.text, app, policy);
      const nerSystem = input.system
        ? await this.runNer(input.system, app, policy)
        : new Map<string, RecognizerResult[]>();
      const { anonymizedText, systemText } =
        await conversation.withStateDetailed((anonymize, entities) => {
          const transform = (
            text: string,
            ner: Map<string, RecognizerResult[]>,
          ) => {
            const results = ner.get(text);
            return anonymize(
              text,
              results?.length ? { additionalResults: results } : undefined,
            );
          };
          const result = {
            anonymizedText: transform(input.text, nerText),
            systemText: input.system
              ? transform(input.system, nerSystem)
              : undefined,
          };
          assertPolicyActions(policy, entities);
          return result;
        }, options);

      const messages: LlmMessage[] = [
        ...(systemText
          ? [{ role: 'system' as const, content: systemText }]
          : []),
        { role: 'user', content: anonymizedText },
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
          const decision = this.toolPolicy.evaluate({
            toolName: call.name,
            appId: input.appId,
            principal: input.principal,
            arguments: call.arguments,
            policyToolDestinations: policy.toolDestinations,
          });
          const allowed =
            decision.allowed &&
            app?.settings.restoreEnabled !== false &&
            app?.settings.toolCalling !== false;
          this.audit?.record(
            allowed
              ? 'TOOL_ARGUMENTS_RESTORED'
              : 'TOOL_ARGUMENTS_RESTORE_DENIED',
            input.appId ?? 'gateway',
            call.name,
            {
              allowed,
              reason: allowed
                ? decision.reason
                : app?.settings.restoreEnabled === false
                  ? 'restoration-disabled'
                  : decision.reason,
              conversation: input.conversationId,
            },
            'proxy',
          );
          return {
            id: call.id,
            name: call.name,
            arguments: allowed
              ? await this.restoreArguments(
                  conversation,
                  call.arguments,
                  decision,
                )
              : this.parseArguments(call.arguments),
            argumentsRestored: allowed,
          };
        }),
      );

      return {
        conversationId: input.conversationId,
        anonymizedText,
        rawContent: llm.content,
        content:
          app?.settings.restoreEnabled === false
            ? llm.content
            : await conversation.deanonymize(llm.content),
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
    access?: ConversationAccess;
  }): Promise<{ conversationId: string; anonymized: unknown }> {
    const app = this.resolveApp(input.appId);
    const policy =
      this.policies?.effectiveForRequest({ appId: input.appId }) ??
      mergePolicyLayers([]);
    const options = this.optionsFor(app, policy);
    const conversation = this.conversation(
      input.conversationId,
      input.appId,
      input.access ?? { ownerId: 'anonymous', shared: false },
    );

    const hold: QuotaHold | undefined = this.billing?.reserve({
      appId: input.appId ?? '',
      endpoint: '/proxy/tool-result',
      text: JSON.stringify(input.result ?? ''),
    });
    try {
      const ner = await this.runNerMany(
        collectTransformStrings(input.result, { keys: true }),
        app,
        policy,
      );
      const anonymized = await conversation.withStateDetailed(
        (anonymize, entities) => {
          const output = mapStructured(
            input.result,
            (text) => {
              if (!text.trim()) return text;
              const results = ner.get(text);
              return anonymize(
                text,
                results?.length ? { additionalResults: results } : undefined,
              );
            },
            { keys: true },
          );
          assertPolicyActions(policy, entities);
          return output;
        },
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
    appId: string | undefined,
    access: ConversationAccess,
  ): AsyncConversation {
    // Tenant + application + owner scoping prevents cross-conversation
    // restoration. Possessing an id is not authorization: another caller maps
    // to a different storage key. JSON keeps the parts unambiguous without
    // NUL bytes (PostgreSQL TEXT rejects 0x00).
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
    decision: ToolDisclosureDecision,
  ): Promise<unknown> {
    const mappings = await conversation.mappingSnapshot();
    return this.toolPolicy.restore(raw, decision, (token, entityType) => {
      if (placeholderEntityType(token) !== entityType) return null;
      const source = [mappings.entityMapping, mappings.encryptMapping].find(
        (mapping) => token in mapping,
      );
      if (!source) return null;
      return this.engine.deanonymize(token, source);
    });
  }

  private resolveApp(appId?: string): AppResponse | null {
    if (!appId) return null;
    const app = this.apps.find(appId);
    if (!app) throw new NotFoundException(`Application '${appId}' not found.`);
    return app;
  }

  private optionsFor(
    app: AppResponse | null,
    policy: EffectivePolicy,
  ): AnonymizeOptions {
    return buildPrivacyOptions({
      app,
      policy,
      recognizers: this.registry.recognizersForCurrentProject(),
      baseRecognizers: this.piiBaseRecognizers(),
      baseScoreThreshold: this.engine.defaultScoreThreshold,
    });
  }

  private piiBaseRecognizers() {
    // The active engine list is the authoritative set in this process: a
    // mandatory name that is not available here is rejected by the pipeline
    // instead of being silently skipped.
    return this.engine.recognizers;
  }

  private async runNer(
    text: string,
    app: AppResponse | null,
    policy: EffectivePolicy,
  ): Promise<Map<string, RecognizerResult[]>> {
    return this.runNerMany([text], app, policy);
  }

  private async runNerMany(
    texts: string[],
    app: AppResponse | null,
    policy: EffectivePolicy,
  ): Promise<Map<string, RecognizerResult[]>> {
    const results = new Map<string, RecognizerResult[]>();
    const { requested, enabled } = requestedNerBackends(
      app,
      this.ner?.backends ?? [],
    );
    if (!enabled) {
      assertDetectionCoverage(policy, requested, 0);
      return results;
    }
    if (!this.ner) {
      if (requested.length) {
        throw new ServiceUnavailableException(
          'NER backends were requested but no NER coordinator is configured.',
        );
      }
      return results;
    }
    let failures = 0;
    for (const text of new Set(texts)) {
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
