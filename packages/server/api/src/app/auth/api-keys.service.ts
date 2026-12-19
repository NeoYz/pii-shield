import { Injectable, OnModuleInit } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import {
  ApiKeyRecord,
  ApiKeysRepository,
  ApiKeyRole,
} from './api-keys.repository';
import { hashToken } from './auth-tokens.service';

const ENV_SEEDS: Array<{ env: string; name: string; role: ApiKeyRole }> = [
  {
    env: 'API_KEY_PLATFORM_ADMIN',
    name: 'platform-admin (env)',
    role: 'platform-admin',
  },
  { env: 'API_KEY_ADMIN', name: 'admin (env)', role: 'admin' },
  { env: 'API_KEY_USER', name: 'user (env)', role: 'user' },
];

@Injectable()
export class ApiKeysService implements OnModuleInit {
  private seeded = false;

  constructor(private readonly repository: ApiKeysRepository) {}

  onModuleInit(): void {
    this.ensureSeeded();
  }

  /** Seed the env-configured keys once, lazily (database may init later). */
  private ensureSeeded(): void {
    if (this.seeded) return;
    try {
      if (this.repository.count() > 0) {
        this.seeded = true;
        return;
      }
      for (const seed of ENV_SEEDS) {
        const value = process.env[seed.env];
        if (!value) continue;
        this.repository.create({
          name: seed.name,
          keyHash: hashToken(value),
          prefix: value.slice(0, 8),
          role: seed.role,
        });
      }
      this.seeded = true;
    } catch {
      // Database not ready yet: retry on the next call.
    }
  }

  list(): ApiKeyRecord[] {
    this.ensureSeeded();
    return this.repository.list();
  }

  listForApp(appId: string): ApiKeyRecord[] {
    this.ensureSeeded();
    return this.repository.list().filter((key) => key.appId === appId);
  }

  findById(id: string): ApiKeyRecord | null {
    this.ensureSeeded();
    return this.repository.findById(id);
  }

  /**
   * Rotate a credential: mint a replacement with the same metadata and give
   * the old key a bounded grace period instead of an abrupt cutoff.
   */
  rotate(
    id: string,
    graceSeconds: number,
  ): {
    key: string;
    record: ApiKeyRecord;
    previousExpiresAt: number;
  } | null {
    this.ensureSeeded();
    const previous = this.repository.findById(id);
    if (!previous || previous.revokedAt) return null;
    const created = this.create({
      name: `${previous.name} (rotated)`,
      role: previous.role,
      appId: previous.appId,
      expiresAt: previous.expiresAt,
      scopes: previous.scopes,
      projectId: previous.projectId,
    });
    const previousExpiresAt =
      Math.floor(Date.now() / 1000) + Math.max(0, graceSeconds);
    this.repository.expire(id, previousExpiresAt);
    return { ...created, previousExpiresAt };
  }

  create(input: {
    name: string;
    role: ApiKeyRole;
    appId?: string | null;
    expiresAt?: number | null;
    scopes?: string[];
    projectId?: string | null;
  }): {
    key: string;
    record: ApiKeyRecord;
  } {
    this.ensureSeeded();
    const key = `psk_${randomBytes(24).toString('base64url')}`;
    const record = this.repository.create({
      name: input.name,
      keyHash: hashToken(key),
      prefix: key.slice(0, 10),
      role: input.role,
      appId: input.appId ?? null,
      expiresAt: input.expiresAt ?? null,
      scopes: input.scopes,
      projectId: input.projectId ?? null,
    });
    return { key, record };
  }

  authenticate(token: string): ApiKeyRecord | null {
    this.ensureSeeded();
    const record = this.repository.findActiveByHash(
      hashToken(token),
      Math.floor(Date.now() / 1000),
    );
    if (!record) return null;
    this.repository.touch(record.id);
    return record;
  }

  revoke(id: string): boolean {
    return this.repository.revoke(id);
  }
}
