/**
 * Centralized security configuration.
 *
 * Development stays convenient (defaults are allowed), but production
 * startup fails closed: authentication cannot be disabled, default secrets
 * are rejected, ephemeral PQC keys and unencrypted durable storage are
 * refused, and proxy/CORS/cookie settings must be explicit and safe.
 */

export type EnvironmentName = 'development' | 'test' | 'production';

export interface ConfigLike {
  get(key: string): unknown;
}

export class InsecureConfigurationError extends Error {
  constructor(readonly problems: string[]) {
    super(
      `Refusing to start with insecure configuration:\n- ${problems.join('\n- ')}`,
    );
    this.name = 'InsecureConfigurationError';
  }
}

export const DEFAULT_CORS_ORIGIN = 'http://localhost:5173';

/**
 * Browser origins allowed by CORS and CSRF checks. One shared definition so
 * the two checks can never disagree.
 */
export function corsOriginList(raw?: string | null): string[] {
  return (raw ?? DEFAULT_CORS_ORIGIN)
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

const KNOWN_DEFAULT_SECRETS = new Set([
  'change-me-in-production',
  'change-me-auth-jwt-secret',
  'dev-secret',
  'secret',
  'user-dev-key',
  'admin-dev-key',
  'platform-admin-dev-key',
]);

const MIN_SECRET_LENGTH = 32;

export function environmentName(
  env: NodeJS.ProcessEnv = process.env,
): EnvironmentName {
  const raw = (
    env.PII_SHIELD_ENV ??
    env.NODE_ENV ??
    'development'
  ).toLowerCase();
  if (raw === 'production' || raw === 'prod') return 'production';
  if (raw === 'test') return 'test';
  return 'development';
}

/** All production-safety problems; empty means the configuration is safe. */
export function validateSecurityConfig(
  config: ConfigLike,
  environment: EnvironmentName = environmentName(),
): string[] {
  const problems: string[] = [];
  const get = (key: string): string => {
    const value = config.get(key);
    if (value === undefined || value === null) return '';
    return typeof value === 'string' ? value : String(value);
  };
  const authEnabled = get('AUTH_ENABLED').toLowerCase() === 'true';

  if (environment !== 'production') return problems;

  if (!authEnabled) {
    problems.push('AUTH_ENABLED must be true in production.');
  }

  const jwtSecret = get('AUTH_JWT_SECRET');
  if (!isStrongSecret(jwtSecret)) {
    problems.push(
      `AUTH_JWT_SECRET must be set to a non-default secret of at least ${MIN_SECRET_LENGTH} characters.`,
    );
  }

  const vaultKey = get('PII_VAULT_KEY');
  if (vaultKey) {
    const decoded = Buffer.from(vaultKey, 'base64');
    if (decoded.length !== 32) {
      problems.push('PII_VAULT_KEY must be 32 bytes encoded as base64.');
    }
  } else if (!isStrongSecret(get('ENCRYPTION_SECRET'))) {
    problems.push(
      'PII_VAULT_KEY (32-byte base64) or a strong ENCRYPTION_SECRET is required to encrypt PII at rest.',
    );
  }

  if (get('ENCRYPTION_BACKEND').toLowerCase() !== 'aes') {
    if (!get('PQC_ENCAPSULATION_KEY') || !get('PQC_DECAPSULATION_KEY')) {
      problems.push(
        'PQC_ENCAPSULATION_KEY and PQC_DECAPSULATION_KEY are required in production: ephemeral ML-KEM keys cannot decrypt data after a restart.',
      );
    }
  }

  const ttl = Number(get('SESSION_TTL_SECONDS') || 86_400);
  if (!Number.isFinite(ttl) || ttl <= 0 || ttl > 31_536_000) {
    problems.push(
      'SESSION_TTL_SECONDS must be a bounded positive value (1..31536000) in production.',
    );
  }

  const trustProxy = get('TRUST_PROXY').toLowerCase();
  if (trustProxy === 'true' || trustProxy === '1') {
    problems.push(
      'TRUST_PROXY must not trust every proxy in production; set TRUST_PROXY=false or a specific hop count / CIDR list.',
    );
  }

  const cors = get('CORS_ORIGIN');
  if (!cors) {
    problems.push('CORS_ORIGIN must be explicitly configured in production.');
  } else {
    const origins = cors.split(',').map((origin) => origin.trim());
    if (origins.includes('*')) {
      problems.push(
        'CORS_ORIGIN must not be "*" when credentials are enabled.',
      );
    }
    if (
      get('ALLOW_INSECURE_CORS').toLowerCase() !== 'true' &&
      origins.some(
        (origin) =>
          /^http:\/\//i.test(origin) ||
          /localhost|127\.0\.0\.1|\[::1\]/i.test(origin),
      )
    ) {
      problems.push(
        'CORS_ORIGIN must use HTTPS and must not point at localhost in production (set ALLOW_INSECURE_CORS=true only for a deliberate exception).',
      );
    }
  }

  if (get('COOKIE_SECURE').toLowerCase() !== 'true') {
    problems.push('COOKIE_SECURE must be true in production.');
  }

  if (
    get('LLM_NER_ENABLED').toLowerCase() === 'true' &&
    !isPrivateDestination(get('LLM_BASE_URL')) &&
    get('ALLOW_EXTERNAL_PII_PROCESSING').toLowerCase() !== 'true'
  ) {
    problems.push(
      'LLM_NER_ENABLED points at an external destination; set ALLOW_EXTERNAL_PII_PROCESSING=true after a privacy review, or use a local model.',
    );
  }

  const bootstrapToken = get('BOOTSTRAP_ADMIN_TOKEN');
  if (authEnabled && !isStrongSecret(bootstrapToken)) {
    problems.push(
      `BOOTSTRAP_ADMIN_TOKEN must be a strong one-time token (>= ${MIN_SECRET_LENGTH} chars) so the first account cannot be claimed by an anonymous caller.`,
    );
  }
  for (const key of [
    'API_KEY_USER',
    'API_KEY_ADMIN',
    'API_KEY_PLATFORM_ADMIN',
  ]) {
    if (KNOWN_DEFAULT_SECRETS.has(get(key))) {
      problems.push(`${key} still uses a documented development default.`);
    }
  }

  return problems;
}

export function assertSecurityConfig(
  config: ConfigLike,
  environment: EnvironmentName = environmentName(),
): void {
  const problems = validateSecurityConfig(config, environment);
  if (problems.length) throw new InsecureConfigurationError(problems);
}

export function isStrongSecret(value: string | undefined): boolean {
  if (!value || value.length < MIN_SECRET_LENGTH) return false;
  return !KNOWN_DEFAULT_SECRETS.has(value);
}

/**
 * Parse Fastify's `trustProxy` option. Never blindly trust `X-Forwarded-For`:
 * the default is `false`, and production rejects `true` in
 * {@link validateSecurityConfig}.
 */
export function parseTrustProxy(
  raw: string | undefined,
  environment: EnvironmentName = environmentName(),
): boolean | number | string[] {
  const value = (raw ?? '').trim();
  if (!value || value.toLowerCase() === 'false' || value === '0') return false;
  if (/^\d+$/.test(value)) return Number(value);
  if (value.toLowerCase() === 'true') {
    // Allowed for local development only; production validation rejects it.
    return environment === 'production' ? false : true;
  }
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function isPrivateDestination(url: string): boolean {
  if (!url) return true;
  try {
    const host = new URL(url).hostname;
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.endsWith('.local') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    );
  } catch {
    return false;
  }
}
