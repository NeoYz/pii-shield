/**
 * Privacy-safe telemetry labels.
 *
 * Metric label values must be bounded (cardinality) and PII-free. Anything
 * identifier-like - app ids, custom recognizer entity names, arbitrary error
 * messages - is either dropped or mapped into a small fixed vocabulary.
 */

const ENDPOINTS = new Set([
  '/anonymize_unique',
  '/detect',
  '/deanonymize',
  '/proxy/chat',
  '/proxy/tool-result',
  '/auth/sign-in',
  '/auth/sign-up',
  '/auth/refresh',
  '/auth/oidc/exchange',
  '/billing',
  '/retention',
]);

const ENTITY_TYPES = new Set([
  'ADDRESS',
  'CREDIT_CARD',
  'DATE_TIME',
  'EMAIL_ADDRESS',
  'IBAN_CODE',
  'IP_ADDRESS',
  'LOCATION',
  'ORGANIZATION',
  'PERSON',
  'PHONE_NUMBER',
  'URL',
  'IN_AADHAAR',
  'IN_BANK_ACCOUNT',
  'IN_DRIVING_LICENSE',
  'IN_IFSC',
  'IN_PAN',
  'IN_PIN_CODE',
  'IN_UPI_ID',
  'IN_VEHICLE_REGISTRATION',
  'IR_BANK_CARD',
  'IR_NATIONAL_ID',
  'IR_SHEBA',
  'US_SSN',
]);

const ERROR_NAMES = new Set([
  'Error',
  'TypeError',
  'RangeError',
  'SyntaxError',
  'BadRequestException',
  'UnauthorizedException',
  'ForbiddenException',
  'NotFoundException',
  'ConflictException',
  'PayloadTooLargeException',
  'HttpException',
  'PiiVaultError',
  'SessionStoreError',
  'NerBackendFailureError',
  'UnsafeRegexError',
  'RegexBudgetExceededError',
  'PiiShieldError',
]);

export function boundedEndpoint(endpoint: string): string {
  return ENDPOINTS.has(endpoint) ? endpoint : 'other';
}

export function boundedEntityType(entityType: string): string {
  return ENTITY_TYPES.has(entityType) ? entityType : 'OTHER';
}

export function boundedDetector(detector: string): string {
  return [
    'regex_engine',
    'async_ner',
    'llm',
    'transformers',
    'presidio',
  ].includes(detector)
    ? detector
    : 'other';
}

const PROVIDERS = new Set([
  'openai',
  'ollama',
  'vllm',
  'deepseek',
  'azure',
  'anthropic',
  'gemini',
  'bedrock',
  'llm',
  'pii-engine',
]);

export function boundedProvider(provider: string): string {
  return PROVIDERS.has(provider) ? provider : 'other';
}

export interface SafeErrorAttributes {
  name: string;
  status?: number;
  code?: string;
}

/** Only non-sensitive error metadata: never the message or stack. */
export function safeErrorAttributes(error: unknown): SafeErrorAttributes {
  const candidate = error as {
    name?: unknown;
    status?: unknown;
    statusCode?: unknown;
    code?: unknown;
  };
  const rawName =
    typeof candidate?.name === 'string' ? candidate.name : 'Error';
  const name = ERROR_NAMES.has(rawName) ? rawName : 'Error';
  const status = [candidate?.status, candidate?.statusCode].find(
    (value) => typeof value === 'number' && value >= 100 && value <= 599,
  ) as number | undefined;
  const rawCode =
    typeof candidate?.code === 'string' ? candidate.code : undefined;
  const code =
    rawCode && /^[A-Za-z][A-Za-z0-9_:-]{1,39}$/.test(rawCode)
      ? rawCode
      : undefined;
  return {
    name,
    ...(status !== undefined ? { status } : {}),
    ...(code !== undefined ? { code } : {}),
  };
}
