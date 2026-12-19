import { Global, Module } from '@nestjs/common';
import { RedisThrottlerStorage } from './redis-throttler.storage';

/**
 * Cross-cutting security providers. Global so infrastructure modules
 * (e.g. ThrottlerModule) can resolve them in their own injection context.
 */
@Global()
@Module({
  providers: [RedisThrottlerStorage],
  exports: [RedisThrottlerStorage],
})
export class SecurityModule {}
