import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  scryptSync,
} from 'node:crypto';
import { ReplacementState, Strategy } from './types';
import { TenantContext } from '../tenant-context';

/* ------------------------------------------------------------------------- */
/* Defaults                                                                   */
/* ------------------------------------------------------------------------- */

export const DEFAULT_STRATEGIES: Record<string, Strategy> = {
  IN_DRIVING_LICENSE: 'replace',
  IN_PIN_CODE: 'replace',
};

/* ------------------------------------------------------------------------- */
/* Encrypt operators: AES-256-GCM (legacy) and ML-KEM-768 + AES-GCM (PQC)      */
/* ------------------------------------------------------------------------- */

const ENCRYPTION_SECRET =
  process.env.ENCRYPTION_SECRET ?? 'change-me-in-production';

interface EncryptionKey {
  id: string;
  key: Buffer;
}

function keyId(key: Buffer): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 16);
}

function buildKeyRing(secret: string, oldSecrets: string): EncryptionKey[] {
  return [secret, ...oldSecrets.split(',').map((value) => value.trim())]
    .filter(Boolean)
    .map((value) => {
      const key = scryptSync(value, 'pii-shield', 32);
      return { id: keyId(key), key };
    });
}

/** Current key first, then previous keys kept for rotation. */
const ENCRYPTION_KEYS = buildKeyRing(
  ENCRYPTION_SECRET,
  process.env.ENCRYPTION_OLD_SECRETS ?? '',
);
const AES_TOKEN_VERSION = 'encv1';

/**
 * Key for tenant-scoped pseudonyms (the `hash` strategy). An unkeyed hash of
 * a phone number or national id is trivially reversible by enumeration; an
 * HMAC keyed per tenant is not.
 */
const PSEUDONYM_SECRET =
  process.env.PII_PSEUDONYM_SECRET ??
  process.env.ENCRYPTION_SECRET ??
  'change-me-in-production';
const PSEUDONYM_MASTER = scryptSync(
  PSEUDONYM_SECRET,
  'pii-shield-pseudonym-v1',
  32,
);
const TENANT_CONTEXT = new TenantContext();

/** Deterministic, tenant-scoped pseudonym for a value. */
export function pseudonymize(value: string, projectId: string): string {
  const key = Buffer.from(
    hkdfSync(
      'sha256',
      PSEUDONYM_MASTER,
      Buffer.from(projectId || 'platform'),
      Buffer.from('pii-shield-hmac-v1'),
      32,
    ),
  );
  return createHmac('sha256', key).update(value, 'utf8').digest('hex');
}

/** Derive a per-tenant key so two tenants never share symmetric material. */
function projectKey(baseKey: Buffer, projectId: string): Buffer {
  return Buffer.from(
    hkdfSync(
      'sha256',
      baseKey,
      Buffer.from(projectId),
      Buffer.from('pii-shield-tenant'),
      32,
    ),
  );
}

export type EncryptBackend = 'pqc' | 'aes';

export const DEFAULT_ENCRYPT_BACKEND: EncryptBackend =
  (process.env.ENCRYPTION_BACKEND ?? 'pqc').toLowerCase() === 'aes'
    ? 'aes'
    : 'pqc';

/* ------------------------------------------------------------------------- */
/* Post-quantum backend (ML-KEM-768 + AES-256-GCM)                            */
/* ------------------------------------------------------------------------- */

const PQC_MAGIC = Buffer.from('\x00PQ');
const PQC_HKDF_INFO = Buffer.from('PII-Shield-PQC-AES256GCM-v1');
const PQC_NONCE_LEN = 12;
const PQC_TAG_LEN = 16;
/** Current layout: magic | version=2 | keyId(8) | len(2) | ... */
const PQC_VERSION = 2;
/** Previous layout: magic | version=1 | len(2) | ... (no key id). */
const PQC_VERSION_NO_KEY_ID = 1;
const PQC_KEY_ID_LEN = 8;
// FIPS 203 ML-KEM-768 sizes.
const ML_KEM_768_EK_BYTES = 1184;
const ML_KEM_768_DK_BYTES = 2400;
const ML_KEM_768_CT_BYTES = 1088;

interface MlKem {
  keygen: () => { publicKey: Uint8Array; secretKey: Uint8Array };
  encapsulate: (publicKey: Uint8Array) => {
    cipherText: Uint8Array;
    sharedSecret: Uint8Array;
  };
  decapsulate: (cipherText: Uint8Array, secretKey: Uint8Array) => Uint8Array;
}

export interface PqcKeyRingInput {
  encapsulationKey: Uint8Array;
  decapsulationKey: Uint8Array;
  /** Previous decapsulation keys, kept only to decrypt older tokens. */
  previousDecapsulationKeys?: Uint8Array[];
}

interface PqcKeyRing {
  ek: Uint8Array;
  /** Current key first; every entry can decrypt tokens that name its id. */
  entries: Array<{ id: string; dk: Uint8Array }>;
}

let mlKem: MlKem | null = null;
let pqcKeys: PqcKeyRing | null = null;

// Hide the dynamic import from TypeScript's CommonJS transform: the
// @noble/post-quantum package is ESM-only and must be import()ed, not required.
const dynamicImport = new Function('specifier', 'return import(specifier)') as (
  specifier: string,
) => Promise<unknown>;

/**
 * Load the ML-KEM implementation (ESM-only). Call once at start-up before the
 * first `pqc` encryption; the Nest bootstrap does this automatically.
 */
export async function initPqc(): Promise<void> {
  if (mlKem) return;
  const module = (await dynamicImport('@noble/post-quantum/ml-kem.js')) as {
    ml_kem768: MlKem;
  };
  mlKem = module.ml_kem768;
}

function getMlKem(): MlKem {
  if (!mlKem) {
    throw new Error(
      'PQC backend not initialised: call await initPqc() before using ENCRYPTION_BACKEND=pqc',
    );
  }
  return mlKem;
}

/** Generate a fresh ML-KEM-768 key pair (persist it; there is no recovery). */
export function generatePqcKeyPair(): {
  encapsulationKey: Uint8Array;
  decapsulationKey: Uint8Array;
} {
  const keys = getMlKem().keygen();
  return {
    encapsulationKey: keys.publicKey,
    decapsulationKey: keys.secretKey,
  };
}

/** Short, non-secret identifier of a decapsulation key (used in tokens). */
export function pqcKeyId(decapsulationKey: Uint8Array): string {
  return createHash('sha256')
    .update(decapsulationKey)
    .digest('hex')
    .slice(0, PQC_KEY_ID_LEN * 2);
}

/**
 * Configure the ML-KEM key ring programmatically (KMS/HSM integration,
 * rotation tooling and tests). The current decapsulation key is used for new
 * tokens; previous keys only decrypt.
 */
export function configurePqcKeys(input: PqcKeyRingInput): void {
  pqcKeys = validatePqcKeyRing(input);
}

function validatePqcKeyRing(input: PqcKeyRingInput): PqcKeyRing {
  if (input.encapsulationKey.length !== ML_KEM_768_EK_BYTES) {
    throw new Error(
      `PQC encapsulation key must be ${ML_KEM_768_EK_BYTES} bytes (ML-KEM-768); got ${input.encapsulationKey.length}.`,
    );
  }
  const seen = new Set<string>();
  const entries: Array<{ id: string; dk: Uint8Array }> = [];
  for (const dk of [
    input.decapsulationKey,
    ...(input.previousDecapsulationKeys ?? []),
  ]) {
    if (dk.length !== ML_KEM_768_DK_BYTES) {
      throw new Error(
        `PQC decapsulation key must be ${ML_KEM_768_DK_BYTES} bytes (ML-KEM-768); got ${dk.length}.`,
      );
    }
    const id = pqcKeyId(dk);
    if (seen.has(id)) continue;
    seen.add(id);
    entries.push({ id, dk });
  }
  return { ek: input.encapsulationKey, entries };
}

function getPqcKeys(): PqcKeyRing {
  if (pqcKeys) return pqcKeys;
  const ekEnv = process.env.PQC_ENCAPSULATION_KEY;
  const dkEnv = process.env.PQC_DECAPSULATION_KEY;
  if (ekEnv && dkEnv) {
    pqcKeys = validatePqcKeyRing({
      encapsulationKey: Buffer.from(ekEnv, 'base64'),
      decapsulationKey: Buffer.from(dkEnv, 'base64'),
      previousDecapsulationKeys: (process.env.PQC_OLD_DECAPSULATION_KEYS ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)
        .map((value) => Buffer.from(value, 'base64')),
    });
    return pqcKeys;
  }

  const environment = (
    process.env.PII_SHIELD_ENV ??
    process.env.NODE_ENV ??
    'development'
  ).toLowerCase();
  if (environment === 'production' || environment === 'prod') {
    throw new Error(
      'PQC_ENCAPSULATION_KEY and PQC_DECAPSULATION_KEY are required in production: ' +
        'an ephemeral key pair cannot decrypt data after a restart.',
    );
  }
  if (process.env.PQC_OLD_DECAPSULATION_KEYS) {
    throw new Error(
      'PQC_OLD_DECAPSULATION_KEYS requires a current PQC_DECAPSULATION_KEY.',
    );
  }
  console.warn(
    'PQC_ENCAPSULATION_KEY / PQC_DECAPSULATION_KEY not set: generating an ephemeral ' +
      'ML-KEM-768 key pair. Set both env vars for production persistence.',
  );
  const keys = getMlKem().keygen();
  pqcKeys = validatePqcKeyRing({
    encapsulationKey: keys.publicKey,
    decapsulationKey: keys.secretKey,
  });
  return pqcKeys;
}

function derivePqcAesKey(sharedSecret: Uint8Array, projectId: string): Buffer {
  return Buffer.from(
    hkdfSync('sha256', sharedSecret, Buffer.from(projectId), PQC_HKDF_INFO, 32),
  );
}

/** ML-KEM-768 + AES-256-GCM. */
export function pqcEncrypt(value: string): string {
  const kem = getMlKem();
  const ring = getPqcKeys();
  const { cipherText, sharedSecret } = kem.encapsulate(ring.ek);
  const key = derivePqcAesKey(sharedSecret, TENANT_CONTEXT.projectId);

  const nonce = randomBytes(PQC_NONCE_LEN);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const encrypted = Buffer.concat([
    cipher.update(value, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();

  const kemBuffer = Buffer.from(cipherText);
  const length = Buffer.alloc(2);
  length.writeUInt16BE(kemBuffer.length, 0);
  const blob = Buffer.concat([
    PQC_MAGIC,
    Buffer.from([PQC_VERSION]),
    Buffer.from(ring.entries[0].id, 'hex'),
    length,
    kemBuffer,
    nonce,
    encrypted,
    tag,
  ]);
  return blob.toString('base64url');
}

/** Decrypt a token produced by {@link pqcEncrypt}. */
export function pqcDecrypt(token: string): string {
  const kem = getMlKem();
  const blob = Buffer.from(token, 'base64url');
  const parsed = parsePqcToken(blob);
  const ring = getPqcKeys();
  const entry = parsed.keyId
    ? ring.entries.find((candidate) => candidate.id === parsed.keyId)
    : ring.entries[0];
  if (!entry) {
    throw new Error(
      `Unknown PQC key id '${parsed.keyId}'; the key was revoked or rotated out.`,
    );
  }

  const sharedSecret = kem.decapsulate(parsed.kemCiphertext, entry.dk);
  const key = derivePqcAesKey(sharedSecret, TENANT_CONTEXT.projectId);
  const decipher = createDecipheriv('aes-256-gcm', key, parsed.nonce);
  decipher.setAuthTag(parsed.tag);
  return Buffer.concat([
    decipher.update(parsed.data),
    decipher.final(),
  ]).toString('utf8');
}

/**
 * Parse current, version-1 and legacy token layouts.
 *
 * - v2: magic | 2 | keyId(8) | len(2) | ...
 * - v1: magic | 1 | len(2) | ...
 * - legacy: magic | len(2) | ...   (a valid ML-KEM-768 length, 1088, cannot
 *   be mistaken for a version byte)
 */
function parsePqcToken(blob: Buffer): {
  keyId?: string;
  kemCiphertext: Buffer;
  nonce: Buffer;
  data: Buffer;
  tag: Buffer;
} {
  if (!blob.subarray(0, PQC_MAGIC.length).equals(PQC_MAGIC)) {
    throw new Error('Not a PQC-encrypted token (invalid magic prefix)');
  }
  const versionByte = blob[PQC_MAGIC.length];
  const version =
    versionByte === PQC_VERSION
      ? 2
      : versionByte === PQC_VERSION_NO_KEY_ID
        ? 1
        : 0;

  let keyId: string | undefined;
  let lengthOffset: number;
  if (version === 2) {
    lengthOffset = PQC_MAGIC.length + 1 + PQC_KEY_ID_LEN;
    if (blob.length < lengthOffset + 2) {
      throw new Error('Malformed PQC token: truncated header');
    }
    keyId = blob.subarray(PQC_MAGIC.length + 1, lengthOffset).toString('hex');
  } else if (version === 1) {
    lengthOffset = PQC_MAGIC.length + 1;
  } else {
    lengthOffset = PQC_MAGIC.length;
  }

  const kemStart = lengthOffset + 2;
  if (blob.length < kemStart + PQC_NONCE_LEN + PQC_TAG_LEN) {
    throw new Error('Malformed PQC token: truncated payload');
  }
  const kemLength = blob.readUInt16BE(lengthOffset);
  if (kemLength !== ML_KEM_768_CT_BYTES) {
    throw new Error(
      `Malformed PQC token: bad KEM ciphertext length ${kemLength}`,
    );
  }
  const nonceStart = kemStart + kemLength;
  if (blob.length < nonceStart + PQC_NONCE_LEN + PQC_TAG_LEN) {
    throw new Error('Malformed PQC token: truncated payload');
  }
  return {
    keyId,
    kemCiphertext: blob.subarray(kemStart, nonceStart),
    nonce: blob.subarray(nonceStart, nonceStart + PQC_NONCE_LEN),
    data: blob.subarray(nonceStart + PQC_NONCE_LEN, blob.length - PQC_TAG_LEN),
    tag: blob.subarray(blob.length - PQC_TAG_LEN),
  };
}

/* ------------------------------------------------------------------------- */
/* Dispatcher                                                                 */
/* ------------------------------------------------------------------------- */

/** Encrypt a value to an opaque token using the selected backend. */
export function encryptValue(
  value: string,
  backend: EncryptBackend = DEFAULT_ENCRYPT_BACKEND,
): string {
  if (backend === 'pqc') return pqcEncrypt(value);

  const projectId = TENANT_CONTEXT.projectId;
  const entry = ENCRYPTION_KEYS[0];
  const iv = randomBytes(12);
  const cipher = createCipheriv(
    'aes-256-gcm',
    projectKey(entry.key, projectId),
    iv,
  );
  cipher.setAAD(aesAad(projectId));
  const encrypted = Buffer.concat([
    cipher.update(value, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${AES_TOKEN_VERSION}.${entry.id}.${Buffer.concat([iv, tag, encrypted]).toString('base64')}`;
}

/** Decrypt a token produced by {@link encryptValue}. */
export function decryptValue(
  token: string,
  backend: EncryptBackend = DEFAULT_ENCRYPT_BACKEND,
): string {
  if (backend === 'pqc') return pqcDecrypt(token);
  const projectId = TENANT_CONTEXT.projectId;

  if (token.startsWith(`${AES_TOKEN_VERSION}.`)) {
    const parts = token.split('.');
    if (parts.length !== 3) throw new Error('Malformed encrypted token');
    const entry = ENCRYPTION_KEYS.find((key) => key.id === parts[1]);
    if (!entry) throw new Error(`Unknown encryption key id '${parts[1]}'`);
    return aesDecrypt(parts[2], entry.key, projectId, true);
  }

  // Legacy `enc:` tokens have no key id or AAD: try every key in the ring.
  const raw = token.replace(/^enc:/, '');
  let lastError: unknown;
  for (const entry of ENCRYPTION_KEYS) {
    try {
      return aesDecrypt(raw, entry.key, projectId, false);
    } catch (cause) {
      lastError = cause;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error('Unable to decrypt legacy token');
}

function aesAad(projectId: string): Buffer {
  return Buffer.from(`pii-shield|${projectId}|${AES_TOKEN_VERSION}`, 'utf8');
}

function aesDecrypt(
  payload: string,
  baseKey: Buffer,
  projectId: string,
  authenticated: boolean,
): string {
  const raw = Buffer.from(payload, 'base64');
  if (raw.length < 28) throw new Error('Malformed encrypted token');
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const data = raw.subarray(28);
  const decipher = createDecipheriv(
    'aes-256-gcm',
    projectKey(baseKey, projectId),
    iv,
  );
  if (authenticated) decipher.setAAD(aesAad(projectId));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString(
    'utf8',
  );
}

/* ------------------------------------------------------------------------- */
/* Fake data operator                                                         */
/* ------------------------------------------------------------------------- */

const FAKE_PEOPLE = [
  'Ananya Rao',
  'Vikram Mehta',
  'Priya Nair',
  'Rohan Kapoor',
  'Meera Iyer',
  'Arjun Desai',
];
const FAKE_LOCATIONS = [
  'Pune',
  'Bengaluru',
  'Jaipur',
  'Kochi',
  'Indore',
  'Chandigarh',
];
const FAKE_ORGS = [
  'Acme Corp',
  'Northwind Traders',
  'Globex Industries',
  'Initech Solutions',
  'Umbrella Retail',
];
const FAKE_EMAIL_DOMAINS = ['example.com', 'example.org', 'example.net'];

function pick<T>(values: T[], n: number): T {
  return values[n % values.length];
}

const MASKABLE = /[\p{L}\p{N}]/u;
const graphemeSegmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

function graphemes(value: string): string[] {
  if (!graphemeSegmenter) return [...value];
  return [...graphemeSegmenter.segment(value)].map((part) => part.segment);
}

/**
 * Keep the last `visible` letters/numbers, bullet the rest.
 *
 * Uses Unicode letter/number categories (not ASCII ranges), so Persian,
 * Arabic-Indic digits, Devanagari and mixed-script identifiers are masked
 * correctly, and iterates grapheme clusters so combining marks and emoji stay
 * intact.
 */
export function maskValue(value: string, visible = 4): string {
  const parts = graphemes(value);
  const sensitive = parts
    .map((part, index) => ({ part, index }))
    .filter((item) => MASKABLE.test(item.part));
  const keep = new Set(sensitive.slice(-visible).map((item) => item.index));
  return parts
    .map((part, index) =>
      keep.has(index) || !MASKABLE.test(part) ? part : '•',
    )
    .join('');
}

export function fakeValue(entityType: string, counter: number): string {
  switch (entityType) {
    case 'PERSON':
      return pick(FAKE_PEOPLE, counter);
    case 'LOCATION':
    case 'ADDRESS':
      return pick(FAKE_LOCATIONS, counter);
    case 'ORGANIZATION':
      return pick(FAKE_ORGS, counter);
    case 'EMAIL_ADDRESS':
      return `user${counter + 1}@${pick(FAKE_EMAIL_DOMAINS, counter)}`;
    case 'PHONE_NUMBER':
      return `+91 90000 ${String(10000 + counter).slice(-5)}`;
    case 'CREDIT_CARD':
      return '4111 1111 1111 1111';
    case 'IP_ADDRESS':
      return `192.0.2.${(counter % 254) + 1}`;
    case 'URL':
      return `https://example.com/resource/${counter + 1}`;
    case 'IN_AADHAAR':
      return `${2000 + counter} 1234 5678`;
    case 'IN_PAN':
      return `ABCDE${String(1000 + counter).slice(-4)}F`;
    case 'IN_UPI_ID':
      return `user${counter + 1}@upi`;
    case 'IN_PIN_CODE':
      return `${400000 + counter}`;
    case 'DATE_TIME':
      return '01 January 2000';
    default:
      return `${entityType.toLowerCase().replace(/_/g, '-')}-${counter + 1}`;
  }
}

/* ------------------------------------------------------------------------- */
/* Replacement assignment                                                     */
/* ------------------------------------------------------------------------- */

export function createReplacementState(namespace?: string): ReplacementState {
  return {
    typeCounters: {},
    valueToPlaceholder: new Map(),
    entityMapping: {},
    hashMapping: {},
    encryptMapping: {},
    fakeCounter: 0,
    namespace,
  };
}

/** Opaque, namespace-bound placeholder, e.g. `{{PII_a1b2c3d4_PERSON_1}}`. */
function placeholderFor(
  entityType: string,
  counter: number,
  namespace?: string,
): string {
  return namespace
    ? `{{PII_${namespace}_${entityType}_${counter}}}`
    : `{{${entityType}_${counter}}}`;
}

/**
 * Compute the replacement for one entity and update `state` in place.
 */
export function assignReplacement(
  value: string,
  entityType: string,
  strategy: Strategy,
  state: ReplacementState,
): string {
  const key = `${entityType}\u0000${value}`;

  switch (strategy) {
    case 'hash': {
      const hash = pseudonymize(value, TENANT_CONTEXT.projectId);
      state.hashMapping[hash] = value;
      return hash;
    }
    case 'encrypt': {
      const token = encryptValue(value);
      state.encryptMapping[token] = value;
      return token;
    }
    case 'redact': {
      // Irreversible: no reverse mapping is retained.
      return `[REDACTED_${entityType}]`;
    }
    case 'mask': {
      // Reversible only while the masked value is unambiguous: widen the
      // visible suffix until it no longer collides with another original.
      let masked = maskValue(value);
      let visible = 4;
      while (
        state.entityMapping[masked] !== undefined &&
        state.entityMapping[masked] !== value
      ) {
        visible += 1;
        masked = maskValue(value, visible);
        if (visible > 16) {
          masked = `${masked}#${Object.keys(state.entityMapping).length}`;
          break;
        }
      }
      state.entityMapping[masked] = value;
      return masked;
    }
    case 'fake': {
      const existing = state.valueToPlaceholder.get(key);
      if (existing !== undefined) return existing;
      let fake = fakeValue(entityType, state.fakeCounter++);
      let guard = 0;
      while (
        state.entityMapping[fake] !== undefined &&
        state.entityMapping[fake] !== value &&
        guard < 10_000
      ) {
        fake = fakeValue(entityType, state.fakeCounter++);
        guard += 1;
      }
      if (
        state.entityMapping[fake] !== undefined &&
        state.entityMapping[fake] !== value
      ) {
        fake = `${fake} #${state.fakeCounter++}`;
      }
      state.valueToPlaceholder.set(key, fake);
      state.entityMapping[fake] = value;
      return fake;
    }
    case 'replace':
    default: {
      const existing = state.valueToPlaceholder.get(key);
      if (existing !== undefined) return existing;
      state.typeCounters[entityType] =
        (state.typeCounters[entityType] ?? 0) + 1;
      const placeholder = placeholderFor(
        entityType,
        state.typeCounters[entityType],
        state.namespace,
      );
      state.valueToPlaceholder.set(key, placeholder);
      state.entityMapping[placeholder] = value;
      return placeholder;
    }
  }
}
