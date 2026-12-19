import test from 'node:test';
import assert from 'node:assert/strict';
import { ForbiddenException } from '@nestjs/common';
import {
  resolveProjectId,
  ProjectLookup,
} from '../src/app/projects/tenant.interceptor';
import { Principal } from '../src/app/auth/principal';
import {
  NerBackendFailureError,
  NerCoordinator,
} from '../src/app/pii/recognizers/ner-coordinator';

const membership = new Map([
  ['project-a', ['user-1']],
  ['project-b', ['user-2']],
]);

const projects: ProjectLookup = {
  findById: (id) => (id.startsWith('project-') ? { id } : null),
  isMember: (projectId, userId) =>
    membership.get(projectId)?.includes(userId) ?? false,
  findMembershipsForUser: (userId) => {
    const found = [...membership.entries()]
      .filter(([, users]) => users.includes(userId))
      .map(([id]) => ({ id }));
    return found.length ? found : [];
  },
  findAll: () => [{ id: 'project-a' }, { id: 'project-b' }],
};

function principal(overrides: Partial<Principal>): Principal {
  return {
    kind: 'user',
    name: 'user',
    subject: 'user-1',
    roles: ['user'],
    isUser: true,
    isAdmin: false,
    isPlatformAdmin: false,
    ...overrides,
  };
}

test('a user with no membership is denied instead of falling back to another tenant', () => {
  assert.throws(
    () =>
      resolveProjectId({
        principal: principal({ subject: 'nobody' }),
        projects,
      }),
    ForbiddenException,
  );
});

test('an authenticated principal without a subject is denied', () => {
  assert.throws(
    () =>
      resolveProjectId({ principal: principal({ subject: null }), projects }),
    ForbiddenException,
  );
});

test('requested projects require membership', () => {
  assert.equal(
    resolveProjectId({
      requested: 'project-a',
      principal: principal({}),
      projects,
    }),
    'project-a',
  );
  assert.throws(
    () =>
      resolveProjectId({
        requested: 'project-b',
        principal: principal({}),
        projects,
      }),
    ForbiddenException,
  );
});

test('platform admins may select any project', () => {
  assert.equal(
    resolveProjectId({
      requested: 'project-b',
      principal: principal({
        isPlatformAdmin: true,
        roles: ['platform-admin'],
      }),
      projects,
    }),
    'project-b',
  );
});

test('open mode keeps the legacy default project', () => {
  assert.equal(
    resolveProjectId({
      principal: principal({
        kind: 'anonymous',
        subject: null,
        isPlatformAdmin: true,
      }),
      projects,
    }),
    'project-a',
  );
});

test('NER failures are fatal in strict mode and never silently empty otherwise', async () => {
  const coordinator = new NerCoordinator([
    {
      id: 'llm',
      enabled: true,
      analyze: async () => {
        throw new Error('backend down');
      },
    },
    { id: 'transformers', enabled: false, analyze: async () => [] },
    { id: 'presidio', enabled: false, analyze: async () => [] },
  ]);

  assert.deepEqual(await coordinator.analyze('text'), []);
  await assert.rejects(
    () => coordinator.analyze('text', undefined, undefined, { strict: true }),
    NerBackendFailureError,
  );
});
