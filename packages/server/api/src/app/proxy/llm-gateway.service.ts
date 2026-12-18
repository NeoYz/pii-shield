import { BadGatewayException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmToolCall {
  id?: string;
  name: string;
  arguments: string;
}

export interface LlmChatResult {
  content: string;
  toolCalls: LlmToolCall[];
}

/**
 * Minimal OpenAI-compatible chat client used by the secure proxy.
 * Talks to the endpoint configured with LLM_BASE_URL / LLM_API_KEY / LLM_MODEL.
 */
@Injectable()
export class LlmGatewayService {
  fetchImpl: typeof fetch = fetch;

  constructor(private readonly config: ConfigService) {}

  get configured(): boolean {
    return Boolean(this.config.get<string>('LLM_BASE_URL'));
  }

  async chat(
    messages: LlmMessage[],
    tools?: unknown[],
  ): Promise<LlmChatResult> {
    const baseUrl = (
      this.config.get<string>('LLM_BASE_URL') ?? 'http://localhost:11434/v1'
    ).replace(/\/$/, '');
    const apiKey = this.config.get<string>('LLM_API_KEY') ?? '';
    const model = this.config.get<string>('LLM_MODEL') ?? 'llama3.1';
    const timeoutMs = Number(
      this.config.get<string>('LLM_TIMEOUT_MS') ?? 60_000,
    );

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await this.fetchImpl(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({
          model,
          messages,
          temperature: 0,
          ...(tools?.length ? { tools } : {}),
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new BadGatewayException(
          `LLM endpoint returned ${response.status}`,
        );
      }
      const payload = (await response.json()) as {
        choices?: Array<{
          message?: {
            content?: string | null;
            tool_calls?: Array<{
              id?: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
        }>;
      };
      const message = payload.choices?.[0]?.message;
      return {
        content: message?.content ?? '',
        toolCalls: (message?.tool_calls ?? []).map((call) => ({
          id: call.id,
          name: call.function?.name ?? '',
          arguments: call.function?.arguments ?? '{}',
        })),
      };
    } catch (cause) {
      if (cause instanceof BadGatewayException) throw cause;
      throw new BadGatewayException(
        `LLM call failed: ${(cause as Error).message}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
