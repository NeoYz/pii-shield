import { Injectable } from '@nestjs/common';
import { TenantContext } from '@pii-shield/core';

/**
 * Request-scoped tenant context for the API.
 *
 * The AsyncLocalStorage primitive lives in `@pii-shield/core` so the engine,
 * SDK and workers can share it without depending on NestJS.
 */
@Injectable()
export class TenantService extends TenantContext {}
