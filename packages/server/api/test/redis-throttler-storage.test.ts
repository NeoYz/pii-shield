import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { createClient } from 'redis';
import { RedisThrottlerStorage } from '../src/app/security/redis-throttler.storage';

const url = process.env.TEST_REDIS_URL;
const skip = url ? false : 'TEST_REDIS_URL is not set';
const prefix = `test-${process.pid}`;

after(async () => {
  if (!url) return;
  const client = createClient({ url });
  await client.connect();
  const keys = await client.keys('pii-shield:throttle:*');
  if (keys.length) await client.del(keys);
  await client.quit();
});

test('without REDIS_URL the in-memory storage still enforces limits', async () => {
  const storage = new RedisThrottlerStorage(new ConfigService({}));
  const first = await storage.increment(
    `${prefix}:memory`,
    60_000,
    2,
    60_000,
    'default',
  );
  assert.equal(first.totalHits, 1);
  assert.equal(first.isBlocked, false);
  await storage.increment(`${prefix}:memory`, 60_000, 2, 60_000, 'default');
  const third = await storage.increment(
    `${prefix}:memory`,
    60_000,
    2,
    60_000,
    'default',
  );
  assert.equal(third.isBlocked, true);
  await storage.onModuleDestroy();
});

test('an unreachable Redis degrades to in-memory instead of failing auth', async () => {
  const storage = new RedisThrottlerStorage(
    new ConfigService({ REDIS_URL: 'redis://127.0.0.1:1' }),
  );
  const result = await storage.increment(
    `${prefix}:down`,
    60_000,
    5,
    60_000,
    'default',
  );
  assert.equal(result.totalHits, 1);
  await storage.onModuleDestroy();
});

test('counters and blocks are shared across instances', { skip }, async () => {
  const config = new ConfigService({ REDIS_URL: url });
  const first = new RedisThrottlerStorage(config);
  const second = new RedisThrottlerStorage(config);
  try {
    const key = `${prefix}:shared`;
    const one = await first.increment(key, 60_000, 5, 60_000, 'default');
    assert.equal(one.totalHits, 1);
    assert.ok(one.timeToExpire > 0);

    const two = await second.increment(key, 60_000, 5, 60_000, 'default');
    assert.equal(two.totalHits, 2);

    const blocked = await second.increment(key, 60_000, 2, 60_000, 'default');
    assert.equal(blocked.isBlocked, true);
    assert.ok(blocked.timeToBlockExpire > 0);

    // The block is visible from the other instance too.
    const fromFirst = await first.increment(key, 60_000, 2, 60_000, 'default');
    assert.equal(fromFirst.isBlocked, true);
  } finally {
    await first.onModuleDestroy();
    await second.onModuleDestroy();
  }
});
