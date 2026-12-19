import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import { createClient, RedisClientType } from 'redis';

type ThrottlerStorageRecord = Awaited<
  ReturnType<ThrottlerStorage['increment']>
>;

/**
 * Sliding hit counter + block key, atomically in Redis.
 * KEYS[1] = hits, KEYS[2] = block
 * ARGV[1] = ttl ms, ARGV[2] = limit, ARGV[3] = block duration ms
 */
const INCREMENT_SCRIPT = `
local hits = redis.call('INCR', KEYS[1])
if hits == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
end
local hitTtl = redis.call('PTTL', KEYS[1])
local blockTtl = redis.call('PTTL', KEYS[2])
local limit = tonumber(ARGV[2])
local blockDuration = tonumber(ARGV[3])
if blockTtl < 0 and blockDuration > 0 and hits > limit then
  redis.call('SET', KEYS[2], '1', 'PX', blockDuration)
  blockTtl = blockDuration
end
if blockTtl < 0 then blockTtl = 0 end
if hitTtl < 0 then hitTtl = 0 end
return { hits, hitTtl, blockTtl }
`;

/**
 * Distributed rate-limit storage for @nestjs/throttler.
 *
 * With `REDIS_URL` set, counters are shared by every API instance. If Redis is
 * unreachable the storage degrades to the in-process implementation (logged)
 * so authentication stays available while still rate-limited per instance.
 */
@Injectable()
export class RedisThrottlerStorage
  implements ThrottlerStorage, OnModuleDestroy
{
  private readonly logger = new Logger(RedisThrottlerStorage.name);
  private readonly fallback = new ThrottlerStorageService();
  private client?: RedisClientType;
  private connecting?: Promise<RedisClientType | null>;

  constructor(private readonly config: ConfigService) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const client = await this.connection();
    if (!client) {
      return this.fallback.increment(
        key,
        ttl,
        limit,
        blockDuration,
        throttlerName,
      );
    }
    try {
      const prefix = `pii-shield:throttle:${throttlerName}:${key}`;
      const response = (await client.eval(INCREMENT_SCRIPT, {
        keys: [prefix, `${prefix}:block`],
        arguments: [
          String(Math.max(1, ttl)),
          String(limit),
          String(Math.max(0, blockDuration)),
        ],
      })) as number[];
      const [totalHits, hitTtl, blockTtl] = response.map(Number);
      return {
        totalHits,
        timeToExpire: seconds(hitTtl),
        isBlocked: blockTtl > 0,
        timeToBlockExpire: seconds(blockTtl),
      };
    } catch (cause) {
      this.logger.warn(
        `Redis throttling failed (${(cause as Error).message}); using in-memory fallback`,
      );
      return this.fallback.increment(
        key,
        ttl,
        limit,
        blockDuration,
        throttlerName,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.fallback.onApplicationShutdown();
    if (this.client?.isOpen) {
      await this.client.quit().catch(() => undefined);
    }
  }

  private connection(): Promise<RedisClientType | null> {
    const url = this.config.get<string>('REDIS_URL');
    if (!url) return Promise.resolve(null);
    if (this.client?.isReady) return Promise.resolve(this.client);
    if (!this.connecting) {
      this.connecting = this.connect(url).finally(() => {
        this.connecting = undefined;
      });
    }
    return this.connecting;
  }

  private async connect(url: string): Promise<RedisClientType | null> {
    const client = createClient({
      url,
      socket: { connectTimeout: 1_000, reconnectStrategy: false },
    }) as RedisClientType;
    client.on('error', (error: Error) => {
      this.logger.warn(`Redis error: ${error.message}`);
    });
    try {
      await client.connect();
      this.client = client;
      return client;
    } catch (cause) {
      this.logger.warn(
        `Redis unavailable (${(cause as Error).message}); using in-memory rate limiting`,
      );
      // With reconnectStrategy=false node-redis closes the failed client
      // itself; calling disconnect() here would reject queued commands with
      // an unhandled "client is closed" error.
      return null;
    }
  }
}

function seconds(milliseconds: number): number {
  return milliseconds > 0 ? Math.ceil(milliseconds / 1000) : 0;
}
