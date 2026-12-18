import test from 'node:test';
import assert from 'node:assert/strict';
import { AddressInfo } from 'node:net';
import { createServer } from 'node:http';
import { ConfigService } from '@nestjs/config';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { DatabaseService } from '../src/app/database/database.service';
import { UsersRepository } from '../src/app/users/users.repository';
import { RefreshTokensRepository } from '../src/app/auth/refresh-tokens.repository';
import { AuthTokensService } from '../src/app/auth/auth-tokens.service';
import { LocalAuthService } from '../src/app/auth/local-auth.service';
import { OidcLoginService } from '../src/app/auth/oidc-login.service';
import { AuditRepository, AuditService } from '../src/app/audit/audit.service';

const ISSUER = 'https://idp.example';
const CLIENT_ID = 'pii-shield-web';

async function setup() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = {
    ...(await exportJWK(publicKey)),
    kid: 'oidc-test',
    alg: 'RS256',
    use: 'sig',
  };

  const jwksServer = createServer((_request, response) => {
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise<void>((resolve) =>
    jwksServer.listen(0, '127.0.0.1', () => resolve()),
  );
  const { port } = jwksServer.address() as AddressInfo;

  const idToken = await new SignJWT({
    email: 'Sso.User@Example.com',
    name: 'SSO User',
    roles: ['platform-admin'],
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'oidc-test' })
    .setSubject('idp-user-1')
    .setIssuer(ISSUER)
    .setAudience(CLIENT_ID)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);

  const tokenRequests: URLSearchParams[] = [];
  const fetchStub = (async (
    url: string | URL | Request,
    init?: RequestInit,
  ) => {
    const target = String(url);
    if (target.includes('.well-known/openid-configuration')) {
      return {
        ok: true,
        json: async () => ({
          issuer: ISSUER,
          authorization_endpoint: `${ISSUER}/authorize`,
          token_endpoint: `${ISSUER}/token`,
          jwks_uri: `http://127.0.0.1:${port}/jwks`,
        }),
      } as Response;
    }
    if (target === `${ISSUER}/token`) {
      tokenRequests.push(new URLSearchParams(String(init?.body)));
      return {
        ok: true,
        json: async () => ({ id_token: idToken }),
      } as Response;
    }
    return { ok: false, status: 404, json: async () => ({}) } as Response;
  }) as unknown as typeof fetch;

  const db = new DatabaseService(
    new ConfigService({ DATABASE_PATH: ':memory:' }),
  );
  db.onModuleInit();
  const config = new ConfigService({
    AUTH_ENABLED: 'true',
    AUTH_JWT_SECRET: 'test-secret',
    OIDC_ISSUER_URL: ISSUER,
    OIDC_CLIENT_ID: CLIENT_ID,
    OIDC_UI_REDIRECT_URI: 'http://localhost:5173/auth/callback',
  });
  const users = new UsersRepository(db);
  const refreshTokens = new RefreshTokensRepository(db);
  const audit = new AuditService(new AuditRepository(db));
  const tokens = new AuthTokensService(config, refreshTokens);
  const localAuth = new LocalAuthService(
    users,
    refreshTokens,
    tokens,
    audit,
    config,
  );
  const service = new OidcLoginService(config, users, localAuth, audit);
  service.fetchImpl = fetchStub;

  return { db, users, service, tokenRequests, jwksServer };
}

test('exchanges an authorization code and provisions the user', async () => {
  const { db, users, service, tokenRequests, jwksServer } = await setup();
  try {
    const session = await service.exchange(
      {
        code: 'auth-code',
        codeVerifier: 'pkce-verifier',
        redirectUri: 'http://localhost:5173/auth/callback',
      },
      {},
    );
    assert.ok(session.accessToken);
    assert.ok(session.refreshToken);
    assert.equal(session.user.email, 'sso.user@example.com');
    assert.equal(session.user.role, 'platform-admin');

    assert.equal(tokenRequests.length, 1);
    const sent = tokenRequests[0];
    assert.equal(sent.get('grant_type'), 'authorization_code');
    assert.equal(sent.get('code'), 'auth-code');
    assert.equal(sent.get('code_verifier'), 'pkce-verifier');
    assert.equal(sent.get('client_id'), CLIENT_ID);

    await service.exchange(
      {
        code: 'auth-code-2',
        codeVerifier: 'pkce-verifier',
        redirectUri: 'http://localhost:5173/auth/callback',
      },
      {},
    );
    assert.equal(users.findAll().length, 1);
  } finally {
    jwksServer.close();
    db.onModuleDestroy();
  }
});

test('the UI config exposes the authorization endpoint', async () => {
  const { db, service, jwksServer } = await setup();
  try {
    const config = await service.uiConfig();
    assert.equal(config.enabled, true);
    assert.equal(config.authorizationEndpoint, `${ISSUER}/authorize`);
    assert.equal(config.clientId, CLIENT_ID);
  } finally {
    jwksServer.close();
    db.onModuleDestroy();
  }
});

test('is disabled when the client id is missing', async () => {
  const db = new DatabaseService(
    new ConfigService({ DATABASE_PATH: ':memory:' }),
  );
  db.onModuleInit();
  const config = new ConfigService({ OIDC_ISSUER_URL: ISSUER });
  const users = new UsersRepository(db);
  const audit = new AuditService(new AuditRepository(db));
  const tokens = new AuthTokensService(config, new RefreshTokensRepository(db));
  const localAuth = new LocalAuthService(
    users,
    new RefreshTokensRepository(db),
    tokens,
    audit,
    config,
  );
  const service = new OidcLoginService(config, users, localAuth, audit);
  const ui = await service.uiConfig();
  assert.equal(ui.enabled, false);
  db.onModuleDestroy();
});
