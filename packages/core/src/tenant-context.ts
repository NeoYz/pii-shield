import { AsyncLocalStorage } from 'node:async_hooks';

export const DEFAULT_PROJECT_ID = '00000000-0000-0000-0000-000000000001';

/**
 * Request-scoped tenant context.
 *
 * The engine never trusts an ambient tenant for authorization - callers resolve
 * membership first - but tenant-scoped crypto (per-tenant keys) and auditing
 * need the active project id. AsyncLocalStorage keeps it request-local without
 * global mutable state.
 */
export class TenantContext {
  private static readonly storage = new AsyncLocalStorage<{
    projectId: string;
  }>();

  run<T>(projectId: string, callback: () => T): T {
    return TenantContext.storage.run({ projectId }, callback);
  }

  get projectId(): string {
    return TenantContext.storage.getStore()?.projectId ?? DEFAULT_PROJECT_ID;
  }
}
