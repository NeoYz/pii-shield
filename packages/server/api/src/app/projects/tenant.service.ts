import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { DEFAULT_PROJECT_ID } from './projects.models';

@Injectable()
export class TenantService {
  /** Shared across instances so any consumer sees the request's tenant. */
  private static readonly storage = new AsyncLocalStorage<{
    projectId: string;
  }>();

  run<T>(projectId: string, callback: () => T): T {
    return TenantService.storage.run({ projectId }, callback);
  }

  get projectId(): string {
    return TenantService.storage.getStore()?.projectId ?? DEFAULT_PROJECT_ID;
  }
}
