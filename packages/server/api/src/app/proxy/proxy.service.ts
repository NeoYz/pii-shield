import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PiiEngine } from '../pii/engine/engine';
import { AnonymizeOptions, Strategy } from '../pii/engine/types';
import { RecognizerRegistryService } from '../recognizers/recognizer-registry.service';
import { AppsService } from '../apps/apps.service';
import { AppResponse } from '../apps/apps.dto';
import { PiiMiddleware } from '../../sdk/middleware';
import { InMemorySessionStore } from '../../sdk/session-store';
import { SqliteSessionStore } from '../../sdk/session-store';
import { ConversationAnonymizer } from '../../sdk/conversation';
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
  /** Tool calls with arguments restored, ready to be executed by the host / MCP. */
  toolCalls: Array<{ id?: string; name: string; arguments: unknown }>;
}

/**
 * The "PII sandwich" gateway:
 *
 *   user text -> anonymize (stable per conversation) -> LLM
 *   LLM answer / tool calls -> restore -> host
 *   tool result -> anonymize into the same conversation -> LLM
 *
 * Tool-call arguments are restored before the host executes them (e.g. an MCP
 * call needs the real host), and tool results are re-anonymized with the same
 * placeholders so the model never sees raw PII across turns.
 */
@Injectable()
export class ProxyService {
  private readonly middleware: PiiMiddleware;

  constructor(
    engine: PiiEngine,
    private readonly registry: RecognizerRegistryService,
    private readonly apps: AppsService,
    private readonly gateway: LlmGatewayService,
    config: ConfigService,
  ) {
    const storePath =
      config.get<string>('CONVERSATION_DB_PATH') ?? 'data/conversations.db';
    this.middleware = new PiiMiddleware({
      engine,
      store:
        storePath === ':memory:'
          ? new InMemorySessionStore()
          : new SqliteSessionStore(storePath),
    });
  }

  async chat(input: {
    conversationId: string;
    text: string;
    appId?: string;
    system?: string;
  }): Promise<ProxyChatResult> {
    const app = this.resolveApp(input.appId);
    const options = this.optionsFor(app);
    const conversation = this.middleware.conversation(input.conversationId);

    const anonymized = conversation.anonymize(input.text, options);

    const messages: LlmMessage[] = [
      ...(input.system
        ? [{ role: 'system' as const, content: input.system }]
        : []),
      { role: 'user', content: anonymized.anonymizedText },
    ];
    const llm = await this.gateway.chat(messages);

    return {
      conversationId: input.conversationId,
      anonymizedText: anonymized.anonymizedText,
      rawContent: llm.content,
      content: conversation.deanonymize(llm.content),
      toolCalls: llm.toolCalls.map((call: LlmToolCall) => ({
        id: call.id,
        name: call.name,
        arguments: this.restoreArguments(conversation, call.arguments),
      })),
    };
  }

  /** Anonymize a tool result into the same conversation before it goes back to the LLM. */
  toolResult(input: {
    conversationId: string;
    result: unknown;
    appId?: string;
    toolName?: string;
  }): { conversationId: string; anonymized: unknown } {
    const app = this.resolveApp(input.appId);
    const options = this.optionsFor(app);
    const conversation = this.middleware.conversation(input.conversationId);

    const anonymized = mapStrings(input.result, (text) => {
      if (!text.trim()) return text;
      return conversation.anonymize(text, options).anonymizedText;
    });

    return { conversationId: input.conversationId, anonymized };
  }

  private restoreArguments(
    conversation: ConversationAnonymizer,
    raw: string,
  ): unknown {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return mapStrings(parsed, (text) => conversation.deanonymize(text));
    } catch {
      return conversation.deanonymize(raw);
    }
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

export function mapStrings(
  value: unknown,
  transform: (text: string) => string,
): unknown {
  if (typeof value === 'string') return transform(value);
  if (Array.isArray(value))
    return value.map((item) => mapStrings(item, transform));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        mapStrings(item, transform),
      ]),
    );
  }
  return value;
}
