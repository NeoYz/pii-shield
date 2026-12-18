import {
  createHash,
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
  scryptSync,
} from 'node:crypto';
import { ReplacementState, Strategy } from './types';
import { TenantService } from '../../projects/tenant.service';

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
const ENCRYPTION_KEY = scryptSync(ENCRYPTION_SECRET, 'pii-shield', 32);
const TENANT_CONTEXT = new TenantService();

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

interface MlKem {
  keygen: () => { publicKey: Uint8Array; secretKey: Uint8Array };
  encapsulate: (publicKey: Uint8Array) => {
    cipherText: Uint8Array;
    sharedSecret: Uint8Array;
  };
  decapsulate: (cipherText: Uint8Array, secretKey: Uint8Array) => Uint8Array;
}

let mlKem: MlKem | null = null;
let pqcKeys: { ek: Uint8Array; dk: Uint8Array } | null = null;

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

function getPqcKeys(): { ek: Uint8Array; dk: Uint8Array } {
  if (pqcKeys) return pqcKeys;
  const ekEnv = process.env.PQC_ENCAPSULATION_KEY;
  const dkEnv = process.env.PQC_DECAPSULATION_KEY;
  if (ekEnv && dkEnv) {
    pqcKeys = {
      ek: Buffer.from(ekEnv, 'base64'),
      dk: Buffer.from(dkEnv, 'base64'),
    };
    return pqcKeys;
  }

  console.warn(
    'PQC_ENCAPSULATION_KEY / PQC_DECAPSULATION_KEY not set: generating an ephemeral ' +
      'ML-KEM-768 key pair. Set both env vars for production persistence.',
  );
  const keys = getMlKem().keygen();
  pqcKeys = { ek: keys.publicKey, dk: keys.secretKey };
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
  const { ek } = getPqcKeys();
  const { cipherText, sharedSecret } = kem.encapsulate(ek);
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
  const { dk } = getPqcKeys();
  const blob = Buffer.from(token, 'base64url');

  if (!blob.subarray(0, 3).equals(PQC_MAGIC)) {
    throw new Error('Not a PQC-encrypted token (invalid magic prefix)');
  }
  const kemLength = blob.readUInt16BE(3);
  const kemCiphertext = blob.subarray(5, 5 + kemLength);
  const nonce = blob.subarray(5 + kemLength, 5 + kemLength + PQC_NONCE_LEN);
  const tag = blob.subarray(blob.length - PQC_TAG_LEN);
  const data = blob.subarray(
    5 + kemLength + PQC_NONCE_LEN,
    blob.length - PQC_TAG_LEN,
  );

  const sharedSecret = kem.decapsulate(kemCiphertext, dk);
  const key = derivePqcAesKey(sharedSecret, TENANT_CONTEXT.projectId);
  const decipher = createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString(
    'utf8',
  );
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

  const iv = randomBytes(12);
  const cipher = createCipheriv(
    'aes-256-gcm',
    projectKey(ENCRYPTION_KEY, TENANT_CONTEXT.projectId),
    iv,
  );
  const encrypted = Buffer.concat([
    cipher.update(value, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `enc:${Buffer.concat([iv, tag, encrypted]).toString('base64')}`;
}

/** Decrypt a token produced by {@link encryptValue}. */
export function decryptValue(
  token: string,
  backend: EncryptBackend = DEFAULT_ENCRYPT_BACKEND,
): string {
  if (backend === 'pqc') return pqcDecrypt(token);

  const raw = Buffer.from(token.replace(/^enc:/, ''), 'base64');
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const data = raw.subarray(28);
  const decipher = createDecipheriv(
    'aes-256-gcm',
    projectKey(ENCRYPTION_KEY, TENANT_CONTEXT.projectId),
    iv,
  );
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

/** Keep the last 4 alphanumeric characters, bullet the rest. */
export function maskValue(value: string): string {
  const chars = [...value];
  const indexes = chars
    .map((char, index) => ({ char, index }))
    .filter((item) => /[A-Za-z0-9]/.test(item.char));
  const keep = new Set(indexes.slice(-4).map((item) => item.index));
  return chars
    .map((char, index) =>
      keep.has(index) || !/[A-Za-z0-9]/.test(char) ? char : '•',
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

export function createReplacementState(): ReplacementState {
  return {
    typeCounters: {},
    valueToPlaceholder: new Map(),
    entityMapping: {},
    hashMapping: {},
    encryptMapping: {},
    fakeCounter: 0,
  };
}

/**
 * Compute the replacement for one entity and update `state` in place.
 * Computes the replacement for one entity and updates `state` in place.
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
      const hash = createHash('sha3-256').update(value, 'utf8').digest('hex');
      state.hashMapping[hash] = value;
      return hash;
    }
    case 'encrypt': {
      const token = encryptValue(value);
      state.encryptMapping[token] = value;
      return token;
    }
    case 'mask': {
      const masked = maskValue(value);
      // Reversible only while the masked value is unambiguous.
      if (
        state.entityMapping[masked] === undefined ||
        state.entityMapping[masked] === value
      ) {
        state.entityMapping[masked] = value;
      }
      return masked;
    }
    case 'fake': {
      const existing = state.valueToPlaceholder.get(key);
      if (existing !== undefined) return existing;
      const fake = fakeValue(entityType, state.fakeCounter++);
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
      const placeholder = `{{${entityType}_${state.typeCounters[entityType]}}}`;
      state.valueToPlaceholder.set(key, placeholder);
      state.entityMapping[placeholder] = value;
      return placeholder;
    }
  }
}
