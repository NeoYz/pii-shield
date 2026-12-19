import {
  createDecipheriv,
  createCipheriv,
  randomBytes,
  scryptSync,
} from 'node:crypto';

/**
 * Reversible codec used to protect serialized conversation state at rest.
 */
export interface ValueCodec {
  encode(text: string): string;
  decode(token: string): string;
}

/** No-op codec: state is stored as plain JSON. */
export class PassthroughCodec implements ValueCodec {
  encode(text: string): string {
    return text;
  }
  decode(token: string): string {
    return token;
  }
}

/** AES-256-GCM codec: `enc:` + base64(iv | tag | ciphertext). */
export class AesGcmCodec implements ValueCodec {
  private readonly key: Buffer;

  constructor(secret: string) {
    this.key = scryptSync(secret, 'pii-shield-codec', 32);
  }

  encode(text: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const encrypted = Buffer.concat([
      cipher.update(text, 'utf8'),
      cipher.final(),
    ]);
    return `enc:${Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64')}`;
  }

  decode(token: string): string {
    const raw = Buffer.from(token.replace(/^enc:/, ''), 'base64');
    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.key,
      raw.subarray(0, 12),
    );
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([
      decipher.update(raw.subarray(28)),
      decipher.final(),
    ]).toString('utf8');
  }
}
