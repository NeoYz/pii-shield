import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigService } from '@nestjs/config';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import {
  CsrfOriginGuard,
  requestOrigin,
  trustedOrigins,
} from '../src/app/auth/csrf-origin.guard';

function context(
  method: string,
  headers: Record<string, string>,
): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ method, headers }) }),
  } as unknown as ExecutionContext;
}

const guard = new CsrfOriginGuard(
  new ConfigService({
    CORS_ORIGIN: 'https://console.example.com,http://localhost:5173',
  }),
);
const COOKIE = 'pii_refresh=refresh-token';

test('the development default origin is trusted when CORS_ORIGIN is unset', () => {
  const defaultGuard = new CsrfOriginGuard(new ConfigService({}));
  assert.equal(
    defaultGuard.canActivate(
      context('POST', {
        cookie: COOKIE,
        origin: 'http://localhost:5173',
      }),
    ),
    true,
  );
});

test('requests without the refresh cookie are not CSRF-checked', () => {
  assert.equal(guard.canActivate(context('POST', {})), true);
});

test('cookie-authenticated unsafe requests require a trusted origin', () => {
  assert.equal(
    guard.canActivate(
      context('POST', {
        cookie: COOKIE,
        origin: 'https://console.example.com',
      }),
    ),
    true,
  );
  assert.throws(
    () =>
      guard.canActivate(
        context('POST', { cookie: COOKIE, origin: 'https://evil.example' }),
      ),
    ForbiddenException,
  );
  assert.throws(
    () => guard.canActivate(context('POST', { cookie: COOKIE })),
    ForbiddenException,
  );
  assert.throws(
    () =>
      guard.canActivate(context('POST', { cookie: COOKIE, origin: 'null' })),
    ForbiddenException,
  );
});

test('a trusted Referer is accepted when Origin is absent', () => {
  assert.equal(
    guard.canActivate(
      context('POST', {
        cookie: COOKIE,
        referer: 'http://localhost:5173/settings?tab=auth',
      }),
    ),
    true,
  );
});

test('safe methods with a cookie are allowed', () => {
  assert.equal(
    guard.canActivate(
      context('GET', { cookie: COOKIE, origin: 'https://evil.example' }),
    ),
    true,
  );
});

test('origins are normalized', () => {
  assert.deepEqual(
    [...trustedOrigins('https://Console.Example.com/,http://localhost:5173')],
    ['https://console.example.com', 'http://localhost:5173'],
  );
  assert.equal(
    requestOrigin({ referer: 'https://console.example.com/app/page' }),
    'https://console.example.com',
  );
  assert.equal(requestOrigin({ origin: 'null' }), null);
  assert.equal(requestOrigin({ origin: 'not a url' }), null);
});
