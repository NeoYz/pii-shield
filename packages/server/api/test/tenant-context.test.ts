import test from 'node:test';
import assert from 'node:assert/strict';
import { Reflector } from '@nestjs/core';
import { ExecutionContext, CallHandler } from '@nestjs/common';
import { defer, firstValueFrom, of } from 'rxjs';
import {
  TenantInterceptor,
  ProjectLookup,
} from '../src/app/projects/tenant.interceptor';
import { TenantService } from '../src/app/projects/tenant.service';
import { Principal } from '../src/app/auth/principal';

const principal: Principal = {
  kind: 'user',
  name: 'user',
  subject: 'user-1',
  roles: ['user'],
  isUser: true,
  isAdmin: false,
  isPlatformAdmin: false,
};

const projects: ProjectLookup & { memberRole: () => 'owner' } = {
  findById: (id) => ({ id }),
  isMember: () => true,
  findMembershipsForUser: () => [{ id: 'project-1' }],
  findAll: () => [{ id: 'project-1' }],
  memberRole: () => 'owner',
};

function context(): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ headers: {}, principal }),
    }),
    getHandler: () => undefined,
    getClass: () => undefined,
  } as unknown as ExecutionContext;
}

test('tenant context survives deferred (async) handler execution', async () => {
  const tenant = new TenantService();
  const interceptor = new TenantInterceptor(
    tenant,
    projects as never,
    { getAllAndOverride: () => undefined } as unknown as Reflector,
  );
  // `defer` runs only on subscription, after intercept() has returned.
  const next: CallHandler = { handle: () => defer(() => of(tenant.projectId)) };

  const value = await firstValueFrom(interceptor.intercept(context(), next));
  assert.equal(value, 'project-1');
  // Outside the request the context is gone (no global leakage).
  assert.notEqual(tenant.projectId, 'project-1');
});
