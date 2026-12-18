import test from 'node:test';
import assert from 'node:assert/strict';
import { AddressInfo } from 'node:net';
import { createServer } from 'node:http';
import { ConfigService } from '@nestjs/config';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import {
  AuthService,
  extractRoles,
  looksLikeJwt,
  OidcSettings,
  principalFromClaims,
} from '../src/app/auth/auth.service';

const settings: OidcSettings = {
  issuer: 'https://idp.example',
  audience: 'pii-api',
  rolesClaim: 'roles',
  userRoles: ['user'],
  adminRoles: ['admin'],
  platformAdminRoles: ['platform-admin'],
};

const authService = (values: Record<string, string>) =>
  new AuthService(new ConfigService(values));

test('principalFromClaims maps admin and user roles', () => {
  const admin = principalFromClaims(
    { sub: 'u1', name: 'Ada', roles: ['admin'] },
    settings,
  );
  assert.equal(admin.kind, 'admin');
  assert.equal(admin.isAdmin, true);
  assert.equal(admin.isUser, true);

  const user = principalFromClaims({ sub: 'u2', roles: ['user'] }, settings);
  assert.equal(user.kind, 'user');
  assert.equal(user.isAdmin, false);

  const none = principalFromClaims({ sub: 'u3' }, settings);
  assert.equal(none.isUser, false);
});

test('roles claim accepts arrays and delimited strings', () => {
  assert.deepEqual(extractRoles(['a', 'b']), ['a', 'b']);
  assert.deepEqual(extractRoles('admin,user'), ['admin', 'user']);
  assert.deepEqual(extractRoles('admin user'), ['admin', 'user']);
  assert.deepEqual(extractRoles(undefined), []);
});

test('looksLikeJwt only accepts compact JWTs', () => {
  assert.equal(looksLikeJwt('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig'), true);
  assert.equal(looksLikeJwt('plain-api-key'), false);
});

test('API keys authenticate as service principals', async () => {
  const auth = authService({
    AUTH_ENABLED: 'true',
    API_KEY_USER: 'user-key',
    API_KEY_ADMIN: 'admin-key',
  });
  const user = await auth.authenticate({
    headers: { 'x-api-key': 'user-key' },
  });
  assert.equal(user?.kind, 'service');
  assert.equal(user?.isAdmin, false);

  const admin = await auth.authenticate({
    headers: { authorization: 'Bearer admin-key' },
  });
  assert.equal(admin?.isAdmin, true);

  assert.equal(
    await auth.authenticate({ headers: { 'x-api-key': 'wrong' } }),
    null,
  );
});

test('open mode accepts everyone when auth is disabled', async () => {
  const auth = authService({ AUTH_ENABLED: 'false' });
  const principal = await auth.authenticate({ headers: {} });
  assert.equal(principal?.kind, 'anonymous');
  assert.equal(principal?.isAdmin, true);
});

test('OIDC JWT is verified against the provider JWKS', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = {
    ...(await exportJWK(publicKey)),
    kid: 'test-key',
    alg: 'RS256',
    use: 'sig',
  };
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve()),
  );
  const { port } = server.address() as AddressInfo;

  const token = await new SignJWT({ name: 'Ada Lovelace', roles: ['admin'] })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
    .setSubject('user-1')
    .setIssuer(settings.issuer)
    .setAudience(settings.audience)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);

  const auth = authService({
    AUTH_ENABLED: 'true',
    OIDC_ISSUER_URL: settings.issuer,
    OIDC_AUDIENCE: settings.audience,
    OIDC_JWKS_URI: `http://127.0.0.1:${port}/jwks`,
  });

  try {
    const principal = await auth.authenticate({
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(principal?.subject, 'user-1');
    assert.equal(principal?.name, 'Ada Lovelace');
    assert.equal(principal?.isAdmin, true);

    const wrongAudience = await new SignJWT({ roles: ['admin'] })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setSubject('user-1')
      .setIssuer(settings.issuer)
      .setAudience('another-api')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
    assert.equal(
      await auth.authenticate({
        headers: { authorization: `Bearer ${wrongAudience}` },
      }),
      null,
    );

    const expired = await new SignJWT({ roles: ['admin'] })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setSubject('user-1')
      .setIssuer(settings.issuer)
      .setAudience(settings.audience)
      .setIssuedAt(Math.floor(Date.now() / 1000) - 1000)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 500)
      .sign(privateKey);
    assert.equal(
      await auth.authenticate({
        headers: { authorization: `Bearer ${expired}` },
      }),
      null,
    );
  } finally {
    server.close();
  }
});

test('platform admin API key outranks admin', async () => {
  const auth = authService({
    AUTH_ENABLED: 'true',
    API_KEY_USER: 'user-key',
    API_KEY_ADMIN: 'admin-key',
    API_KEY_PLATFORM_ADMIN: 'platform-key',
  });
  const platform = await auth.authenticate({
    headers: { 'x-api-key': 'platform-key' },
  });
  assert.equal(platform?.isPlatformAdmin, true);
  assert.equal(platform?.isAdmin, true);

  const admin = await auth.authenticate({
    headers: { 'x-api-key': 'admin-key' },
  });
  assert.equal(admin?.isAdmin, true);
  assert.equal(admin?.isPlatformAdmin, false);
});

test('platform admin role is mapped from OIDC claims', () => {
  const principal = principalFromClaims(
    { sub: 'u1', roles: ['platform-admin'] },
    settings,
  );
  assert.equal(principal.isPlatformAdmin, true);
  assert.equal(principal.isAdmin, true);
  assert.equal(principal.kind, 'platform-admin');
});
