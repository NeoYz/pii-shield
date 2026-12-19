import {
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface ProviderConfig {
  id: string;
  baseUrl: string;
  apiKey: string;
  models: string[];
}

export interface ResolvedProvider {
  provider: ProviderConfig;
  model: string;
}

interface ModelRoute {
  provider: string;
  model?: string;
}

interface CircuitState {
  failures: number;
  openedAt: number;
}

/**
 * Provider registry, model routing and per-provider circuit breaker.
 *
 * All initially supported providers (OpenAI-compatible endpoints, Ollama,
 * vLLM, DeepSeek) speak the same chat-completions protocol, so one adapter is
 * enough; the registry only changes base URL, credentials and model names.
 * Additional providers (Azure, Anthropic, Gemini, Bedrock) need their own
 * adapter later.
 */
@Injectable()
export class ProviderRegistry {
  private readonly logger = new Logger(ProviderRegistry.name);
  private readonly providers = new Map<string, ProviderConfig>();
  private readonly routes: Record<string, ModelRoute>;
  private readonly circuits = new Map<string, CircuitState>();
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly strictModels: boolean;
  readonly defaultProvider: ProviderConfig;

  constructor(config: ConfigService) {
    const baseUrl = (
      config.get<string>('LLM_BASE_URL') ?? 'http://localhost:11434/v1'
    ).replace(/\/$/, '');
    this.defaultProvider = {
      id: config.get<string>('LLM_PROVIDER') ?? 'default',
      baseUrl,
      apiKey: config.get<string>('LLM_API_KEY') ?? '',
      models: [config.get<string>('LLM_MODEL') ?? 'llama3.1'],
    };
    this.providers.set(this.defaultProvider.id, this.defaultProvider);

    for (const provider of parseProviders(
      config.get<string>('LLM_PROVIDERS'),
    )) {
      this.providers.set(provider.id, provider);
    }
    this.routes = parseRoutes(config.get<string>('LLM_MODEL_ROUTES'));
    this.failureThreshold = positiveInt(
      config.get<string>('LLM_CIRCUIT_THRESHOLD'),
      5,
    );
    this.cooldownMs = positiveInt(
      config.get<string>('LLM_CIRCUIT_COOLDOWN_MS'),
      30_000,
    );
    this.strictModels =
      (config.get<string>('LLM_STRICT_MODELS') ?? 'false') === 'true';
  }

  /** Models advertised by `GET /v1/models` (configured + routed). */
  listModels(): Array<{ id: string; object: 'model'; owned_by: string }> {
    const seen = new Map<string, string>();
    for (const provider of this.providers.values()) {
      for (const model of provider.models) seen.set(model, provider.id);
    }
    for (const [model, route] of Object.entries(this.routes)) {
      seen.set(model, route.provider);
    }
    return [...seen.entries()].map(([id, owner]) => ({
      id,
      object: 'model',
      owned_by: owner,
    }));
  }

  resolve(model: string): ResolvedProvider {
    const route = this.routes[model];
    if (route) {
      const provider = this.providers.get(route.provider);
      if (!provider) {
        throw new ServiceUnavailableException(
          `Model route '${model}' points at unknown provider '${route.provider}'.`,
        );
      }
      return { provider, model: route.model ?? model };
    }
    for (const provider of this.providers.values()) {
      if (provider.models.includes(model)) return { provider, model };
    }
    if (this.strictModels) {
      throw new NotFoundException(`Model '${model}' not found.`);
    }
    return { provider: this.defaultProvider, model };
  }

  /** Throw while the provider's circuit is open. */
  ensureAvailable(providerId: string): void {
    const state = this.circuits.get(providerId);
    if (!state?.openedAt) return;
    if (Date.now() - state.openedAt >= this.cooldownMs) {
      // Half-open: allow one probe request.
      state.openedAt = 0;
      return;
    }
    throw new ServiceUnavailableException(
      `LLM provider '${providerId}' is temporarily unavailable (circuit open).`,
    );
  }

  recordSuccess(providerId: string): void {
    this.circuits.set(providerId, { failures: 0, openedAt: 0 });
  }

  recordFailure(providerId: string): void {
    const state = this.circuits.get(providerId) ?? {
      failures: 0,
      openedAt: 0,
    };
    state.failures += 1;
    if (state.failures >= this.failureThreshold) {
      state.openedAt = Date.now();
      this.logger.warn(
        `Circuit opened for LLM provider '${providerId}' after ${state.failures} failures.`,
      );
    }
    this.circuits.set(providerId, state);
  }

  circuit(providerId: string): CircuitState {
    return this.circuits.get(providerId) ?? { failures: 0, openedAt: 0 };
  }
}

function parseProviders(raw: string | undefined): ProviderConfig[] {
  if (!raw) return [];
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed)) {
    throw new Error('LLM_PROVIDERS must be a JSON array of provider objects.');
  }
  return parsed.map((entry, index) => {
    const item = entry as Partial<ProviderConfig>;
    if (!item.id || !item.baseUrl) {
      throw new Error(`LLM_PROVIDERS[${index}] requires 'id' and 'baseUrl'.`);
    }
    return {
      id: String(item.id),
      baseUrl: String(item.baseUrl).replace(/\/$/, ''),
      apiKey: String(item.apiKey ?? ''),
      models: Array.isArray(item.models) ? item.models.map(String) : [],
    };
  });
}

function parseRoutes(raw: string | undefined): Record<string, ModelRoute> {
  if (!raw) return {};
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(
      'LLM_MODEL_ROUTES must be a JSON object mapping model -> { provider, model }.',
    );
  }
  const routes: Record<string, ModelRoute> = {};
  for (const [model, value] of Object.entries(
    parsed as Record<string, ModelRoute>,
  )) {
    if (!value?.provider) {
      throw new Error(`LLM_MODEL_ROUTES['${model}'] requires a 'provider'.`);
    }
    routes[model] = {
      provider: String(value.provider),
      model: value.model ? String(value.model) : undefined,
    };
  }
  return routes;
}

function positiveInt(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}
