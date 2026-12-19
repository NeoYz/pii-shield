import { Global, Module } from '@nestjs/common';
import { ProviderRegistry } from './provider-registry';

/**
 * Provider registry shared by the gateway and application management.
 *
 * Kept in its own global module so `AppsService` can validate model references
 * without importing `GatewayModule` (which depends on `AppsModule`).
 */
@Global()
@Module({
  providers: [ProviderRegistry],
  exports: [ProviderRegistry],
})
export class ProviderModule {}
