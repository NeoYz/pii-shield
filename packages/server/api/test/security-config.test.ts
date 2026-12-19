import test from 'node:test';
import assert from 'node:assert/strict';
import {
  environmentName,
  parseTrustProxy,
  validateSecurityConfig,
} from '../src/app/config/security-config';

function config(values: Record<string, string>) {
  return { get: (key: string) => values[key] };
}

const SECURE_PRODUCTION = {
  AUTH_ENABLED: 'true',
  AUTH_JWT_SECRET: 'j'.repeat(48),
  PII_VAULT_KEY: Buffer.alloc(32, 7).toString('base64'),
  ENCRYPTION_BACKEND: 'aes',
  SESSION_TTL_SECONDS: '3600',
  TRUST_PROXY: 'false',
  CORS_ORIGIN: 'https://console.example.com',
  COOKIE_SECURE: 'true',
  BOOTSTRAP_ADMIN_TOKEN: 'b'.repeat(48),
};

test('a fully hardened production configuration has no problems', () => {
  assert.deepEqual(
    validateSecurityConfig(config(SECURE_PRODUCTION), 'production'),
    [],
  );
});

test('production rejects disabled authentication', () => {
  const problems = validateSecurityConfig(
    config({ ...SECURE_PRODUCTION, AUTH_ENABLED: 'false' }),
    'production',
  );
  assert.ok(problems.some((problem) => problem.includes('AUTH_ENABLED')));
});

test('production rejects default or short secrets', () => {
  for (const secret of ['change-me-auth-jwt-secret', 'short']) {
    const problems = validateSecurityConfig(
      config({ ...SECURE_PRODUCTION, AUTH_JWT_SECRET: secret }),
      'production',
    );
    assert.ok(problems.some((problem) => problem.includes('AUTH_JWT_SECRET')));
  }
});

test('production rejects an invalid vault key', () => {
  const problems = validateSecurityConfig(
    config({ ...SECURE_PRODUCTION, PII_VAULT_KEY: 'dG9vLXNob3J0' }),
    'production',
  );
  assert.ok(problems.some((problem) => problem.includes('PII_VAULT_KEY')));
});

test('production rejects ephemeral PQC keys', () => {
  const problems = validateSecurityConfig(
    config({
      ...SECURE_PRODUCTION,
      ENCRYPTION_BACKEND: 'pqc',
      PQC_ENCAPSULATION_KEY: '',
    }),
    'production',
  );
  assert.ok(
    problems.some((problem) => problem.includes('PQC_ENCAPSULATION_KEY')),
  );
});

test('production rejects unbounded retention, open proxies and insecure CORS', () => {
  const problems = validateSecurityConfig(
    config({
      ...SECURE_PRODUCTION,
      SESSION_TTL_SECONDS: '0',
      TRUST_PROXY: 'true',
      CORS_ORIGIN: 'http://localhost:5173',
      COOKIE_SECURE: 'false',
    }),
    'production',
  );
  assert.ok(
    problems.some((problem) => problem.includes('SESSION_TTL_SECONDS')),
  );
  assert.ok(problems.some((problem) => problem.includes('TRUST_PROXY')));
  assert.ok(problems.some((problem) => problem.includes('CORS_ORIGIN')));
  assert.ok(problems.some((problem) => problem.includes('COOKIE_SECURE')));
});

test('production requires an explicit bootstrap token', () => {
  const problems = validateSecurityConfig(
    config({ ...SECURE_PRODUCTION, BOOTSTRAP_ADMIN_TOKEN: '' }),
    'production',
  );
  assert.ok(
    problems.some((problem) => problem.includes('BOOTSTRAP_ADMIN_TOKEN')),
  );
});

test('external LLM NER requires explicit authorization', () => {
  const problems = validateSecurityConfig(
    config({
      ...SECURE_PRODUCTION,
      LLM_NER_ENABLED: 'true',
      LLM_BASE_URL: 'https://api.example.com/v1',
    }),
    'production',
  );
  assert.ok(
    problems.some((problem) =>
      problem.includes('ALLOW_EXTERNAL_PII_PROCESSING'),
    ),
  );
});

test('development configuration is not blocked', () => {
  assert.deepEqual(validateSecurityConfig(config({}), 'development'), []);
});

test('environment names are explicit and default to development', () => {
  assert.equal(environmentName({}), 'development');
  assert.equal(environmentName({ NODE_ENV: 'production' }), 'production');
  assert.equal(environmentName({ PII_SHIELD_ENV: 'test' }), 'test');
});

test('trustProxy is disabled by default and never blindly enabled in production', () => {
  assert.equal(parseTrustProxy(undefined, 'production'), false);
  assert.equal(parseTrustProxy('true', 'production'), false);
  assert.equal(parseTrustProxy('true', 'development'), true);
  assert.equal(parseTrustProxy('false', 'development'), false);
  assert.equal(parseTrustProxy('1', 'production'), 1);
  assert.deepEqual(parseTrustProxy('10.0.0.0/8,127.0.0.1', 'production'), [
    '10.0.0.0/8',
    '127.0.0.1',
  ]);
});
