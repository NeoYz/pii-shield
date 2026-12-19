import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
  scryptSync,
} from 'node:crypto';

/**
 * Authenticated encryption for PII at rest.
 *
 * Ciphertext format (versioned):
 *
 *   psv1.<keyId>.<base64url(iv | tag | ciphertext)>
 *
 * - AES-256-GCM with a fresh random 96-bit nonce per record.
 * - A per-tenant data key is derived from the master key with HKDF, so two
 *   tenants never share symmetric material.
 * - The associated data binds a ciphertext to its tenant, record and field:
 *   copying a mapping from one session (or project) into another makes
 *   decryption fail.
 * - `keyId` identifies the master key, which enables rotation: new records
 *   use the current key while old records stay decryptable with a listed
 *   previous key.
 */
export interface VaultContext {
  projectId: string;
  recordId: string;
  field: string;
}

export interface PiiVaultOptions {
  masterKey: Buffer;
  /** Previous master keys, kept only to decrypt records written before rotation. */
  oldKeys?: Buffer[];
}

const VERSION = 'psv1';
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const HKDF_INFO = Buffer.from('pii-shield-vault-dek-v1');
const AAD_PREFIX = 'pii-vault|psv1';

export class PiiVaultError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PiiVaultError';
  }
}

export class PiiVault {
  private readonly current: { keyId: string; key: Buffer };
  private readonly keysById = new Map<string, Buffer>();

  constructor(options: PiiVaultOptions) {
    assertKey(options.masterKey);
    this.current = {
      keyId: keyIdOf(options.masterKey),
      key: Buffer.from(options.masterKey),
    };
    this.keysById.set(this.current.keyId, this.current.key);
    for (const oldKey of options.oldKeys ?? []) {
      assertKey(oldKey);
      this.keysById.set(keyIdOf(oldKey), Buffer.from(oldKey));
    }
  }

  /** Build a vault from configuration, deriving a development key if needed. */
  static fromConfig(config: {
    get<T = string>(key: string): T | undefined;
  }): PiiVault {
    const explicit = config.get<string>('PII_VAULT_KEY');
    const secret = config.get<string>('ENCRYPTION_SECRET');
    const masterKey = explicit
      ? decodeKey(explicit)
      : deriveDevelopmentKey(secret ?? 'change-me-in-production');
    const oldKeys = (config.get<string>('PII_VAULT_OLD_KEYS') ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)
      .map(decodeKey);
    return new PiiVault({ masterKey, oldKeys });
  }

  get keyId(): string {
    return this.current.keyId;
  }

  isEncrypted(token: string): boolean {
    return typeof token === 'string' && token.startsWith(`${VERSION}.`);
  }

  /** Master key ids this vault can currently decrypt (current + old keys). */
  keyIds(): string[] {
    return [...this.keysById.keys()].sort();
  }

  hasKeyId(keyId: string): boolean {
    return this.keysById.has(keyId);
  }

  /** Key id embedded in a versioned token, or null for legacy/plaintext. */
  keyIdOfToken(token: string): string | null {
    if (!this.isEncrypted(token)) return null;
    return token.split('.')[1] ?? null;
  }

  /** Encrypt a value for one tenant/record/field. */
  encrypt(plaintext: string, context: VaultContext): string {
    const key = this.tenantKey(this.current.key, context.projectId);
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(aad(context));
    const ciphertext = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return [
      VERSION,
      this.current.keyId,
      Buffer.concat([nonce, tag, ciphertext]).toString('base64url'),
    ].join('.');
  }

  /**
   * Decrypt a value. Legacy values written before the vault existed are
   * returned unchanged so the caller can migrate them (`isEncrypted` tells
   * the two cases apart).
   */
  decrypt(token: string, context: VaultContext): string {
    if (!this.isEncrypted(token)) return token;
    const parts = token.split('.');
    if (parts.length !== 3) {
      throw new PiiVaultError('Malformed vault token.');
    }
    const masterKey = this.keysById.get(parts[1]);
    if (!masterKey) {
      throw new PiiVaultError(
        `Unknown vault key id '${parts[1]}'; cannot decrypt record.`,
      );
    }
    const blob = Buffer.from(parts[2], 'base64url');
    if (blob.length < NONCE_BYTES + TAG_BYTES) {
      throw new PiiVaultError('Malformed vault token payload.');
    }
    const nonce = blob.subarray(0, NONCE_BYTES);
    const tag = blob.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES);
    const ciphertext = blob.subarray(NONCE_BYTES + TAG_BYTES);
    try {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        this.tenantKey(masterKey, context.projectId),
        nonce,
      );
      decipher.setAAD(aad(context));
      decipher.setAuthTag(tag);
      return Buffer.concat([
        decipher.update(ciphertext),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      throw new PiiVaultError(
        'Vault authentication failed: wrong key, tenant or record context.',
      );
    }
  }

  private tenantKey(masterKey: Buffer, projectId: string): Buffer {
    return Buffer.from(
      hkdfSync(
        'sha256',
        masterKey,
        Buffer.from(projectId || 'platform', 'utf8'),
        HKDF_INFO,
        KEY_BYTES,
      ),
    );
  }
}

export function aad(context: VaultContext): Buffer {
  return Buffer.from(
    `${AAD_PREFIX}|${context.projectId || ''}|${context.recordId}|${context.field}`,
    'utf8',
  );
}

export function keyIdOf(key: Buffer): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 16);
}

function assertKey(key: Buffer): void {
  if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) {
    throw new PiiVaultError(
      `Vault master keys must be ${KEY_BYTES} bytes (got ${key?.length ?? 0}).`,
    );
  }
}

function decodeKey(value: string): Buffer {
  const key = Buffer.from(value, 'base64');
  if (key.length !== KEY_BYTES) {
    throw new PiiVaultError(
      `PII_VAULT_KEY must be ${KEY_BYTES} bytes of base64 (got ${key.length}).`,
    );
  }
  return key;
}

function deriveDevelopmentKey(secret: string): Buffer {
  return scryptSync(secret, 'pii-shield-vault-v1', KEY_BYTES);
}
