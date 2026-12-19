import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createRemoteJWKSet, jwtVerify, JWTPayload } from 'jose';
import { timingSafeEqual } from 'node:crypto';
import { AuthenticatedRequest, Principal } from './principal';
import { ApiKeysService } from './api-keys.service';

export interface OidcSettings {
  issuer: string;
  audience: string;
  jwksUri?: string;
  rolesClaim: string;
  userRoles: string[];
  adminRoles: string[];
  platformAdminRoles: string[];
}

/**
 * Optional authentication.
 *
 * - `AUTH_ENABLED=false` (default): open mode, every caller is an anonymous
 *   admin.
 * - `AUTH_ENABLED=true`: either an API key (`X-API-Key` / bearer) or an OIDC
 *   JWT bearer token is accepted. OIDC tokens are verified against the
 *   provider's JWKS with issuer + audience checks; roles come from a
 *   configurable claim (`OIDC_ROLES_CLAIM`, default `roles`).
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private jwks?: ReturnType<typeof createRemoteJWKSet>;
  private jwksUriPromise?: Promise<string>;

  constructor(
    private readonly config: ConfigService,
    private readonly apiKeys?: ApiKeysService,
  ) {}

  get enabled(): boolean {
    return (
      (this.config.get<string>('AUTH_ENABLED') ?? 'false').toLowerCase() ===
      'true'
    );
  }

  get oidcSettings(): OidcSettings | null {
    const issuer = this.config
      .get<string>('OIDC_ISSUER_URL')
      ?.replace(/\/$/, '');
    const audience = this.config.get<string>('OIDC_AUDIENCE');
    if (!issuer || !audience) return null;
    return {
      issuer,
      audience,
      jwksUri: this.config.get<string>('OIDC_JWKS_URI'),
      rolesClaim: this.config.get<string>('OIDC_ROLES_CLAIM') ?? 'roles',
      userRoles: splitList(
        this.config.get<string>('AUTH_USER_ROLES') ?? 'user',
      ),
      adminRoles: splitList(
        this.config.get<string>('AUTH_ADMIN_ROLES') ?? 'admin',
      ),
      platformAdminRoles: splitList(
        this.config.get<string>('AUTH_PLATFORM_ADMIN_ROLES') ??
          'platform-admin',
      ),
    };
  }

  get openPrincipal(): Principal {
    return {
      kind: 'anonymous',
      name: 'open',
      subject: null,
      roles: [],
      isUser: true,
      isAdmin: true,
      isPlatformAdmin: true,
      expiresAt: null,
      appId: null,
      scopes: ['*'],
    };
  }

  async authenticate(request: AuthenticatedRequest): Promise<Principal | null> {
    if (!this.enabled) return this.openPrincipal;

    const token = extractToken(request);
    if (!token) return null;

    // API keys are checked first: static, constant-time, no network.
    const keyPrincipal = this.authenticateApiKey(token);
    if (keyPrincipal) return keyPrincipal;

    if (looksLikeJwt(token)) {
      const local = await this.verifyLocalToken(token);
      if (local) return local;
      const settings = this.oidcSettings;
      if (settings) return this.verifyOidcToken(token, settings);
    }
    return null;
  }

  private async verifyLocalToken(token: string): Promise<Principal | null> {
    try {
      const secret = new TextEncoder().encode(
        this.config.get<string>('AUTH_JWT_SECRET') ??
          'change-me-auth-jwt-secret',
      );
      const { payload } = await jwtVerify(token, secret, {
        issuer: 'pii-shield',
        audience: 'pii-shield-api',
        algorithms: ['HS256'],
      });
      const role = String(payload.role ?? 'user');
      const roles =
        role === 'platform-admin'
          ? ['platform-admin', 'admin', 'user']
          : role === 'admin'
            ? ['admin', 'user']
            : ['user'];
      return {
        kind:
          role === 'platform-admin'
            ? 'platform-admin'
            : role === 'admin'
              ? 'admin'
              : 'user',
        name: String(payload.name ?? payload.email ?? 'user'),
        subject: typeof payload.sub === 'string' ? payload.sub : null,
        roles,
        isUser: true,
        isAdmin: roles.includes('admin'),
        isPlatformAdmin: roles.includes('platform-admin'),
        expiresAt: payload.exp ?? null,
      };
    } catch {
      return null;
    }
  }

  private authenticateApiKey(token: string): Principal | null {
    const stored = this.apiKeys?.authenticate(token);
    if (stored) {
      const roles =
        stored.role === 'platform-admin'
          ? ['platform-admin', 'admin', 'user']
          : stored.role === 'admin'
            ? ['admin', 'user']
            : ['user'];
      return {
        kind: 'service',
        name: stored.name,
        subject: `api-key:${stored.id}`,
        roles,
        isUser: true,
        isAdmin: roles.includes('admin'),
        isPlatformAdmin: roles.includes('platform-admin'),
        expiresAt: stored.expiresAt,
        appId: stored.appId,
        scopes: stored.scopes,
        projectId: stored.projectId,
      };
    }

    const platformAdminKey =
      this.config.get<string>('API_KEY_PLATFORM_ADMIN') ?? '';
    const adminKey = this.config.get<string>('API_KEY_ADMIN') ?? '';
    const userKey = this.config.get<string>('API_KEY_USER') ?? '';

    if (platformAdminKey && secureEqual(token, platformAdminKey)) {
      return {
        kind: 'service',
        name: 'platform-admin-service',
        subject: 'api-key:platform-admin',
        roles: ['platform-admin', 'admin', 'user'],
        isUser: true,
        isAdmin: true,
        isPlatformAdmin: true,
        expiresAt: null,
        appId: null,
        scopes: ['*'],
      };
    }
    if (adminKey && secureEqual(token, adminKey)) {
      return {
        kind: 'service',
        name: 'admin-service',
        subject: 'api-key:admin',
        roles: ['admin', 'user'],
        isUser: true,
        isAdmin: true,
        isPlatformAdmin: false,
        expiresAt: null,
        appId: null,
        scopes: ['*'],
      };
    }
    if (userKey && secureEqual(token, userKey)) {
      return {
        kind: 'service',
        name: 'user-service',
        subject: 'api-key:user',
        roles: ['user'],
        isUser: true,
        isAdmin: false,
        isPlatformAdmin: false,
        expiresAt: null,
        appId: null,
        scopes: ['*'],
      };
    }
    return null;
  }

  private async verifyOidcToken(
    token: string,
    settings: OidcSettings,
  ): Promise<Principal | null> {
    try {
      const jwks = await this.getJwks(settings);
      const { payload } = await jwtVerify(token, jwks, {
        issuer: settings.issuer,
        audience: settings.audience,
      });
      return principalFromClaims(payload, settings);
    } catch (cause) {
      this.logger.warn(`OIDC token rejected: ${(cause as Error).message}`);
      return null;
    }
  }

  private async getJwks(
    settings: OidcSettings,
  ): Promise<ReturnType<typeof createRemoteJWKSet>> {
    if (this.jwks) return this.jwks;
    const jwksUri =
      settings.jwksUri ?? (await this.discoverJwksUri(settings.issuer));
    this.jwks = createRemoteJWKSet(new URL(jwksUri));
    return this.jwks;
  }

  private discoverJwksUri(issuer: string): Promise<string> {
    if (!this.jwksUriPromise) {
      this.jwksUriPromise = (async () => {
        const response = await fetch(
          `${issuer}/.well-known/openid-configuration`,
        );
        if (!response.ok) {
          throw new Error(`OIDC discovery failed: ${response.status}`);
        }
        const document = (await response.json()) as { jwks_uri?: string };
        if (!document.jwks_uri)
          throw new Error('OIDC discovery document has no jwks_uri');
        return document.jwks_uri;
      })();
    }
    return this.jwksUriPromise;
  }
}

/* ------------------------------------------------------------------------- */
/* Helpers (exported for tests)                                                */
/* ------------------------------------------------------------------------- */

export function principalFromClaims(
  payload: JWTPayload,
  settings: OidcSettings,
): Principal {
  const roles = extractRoles(payload[settings.rolesClaim]);
  const isPlatformAdmin = roles.some((role) =>
    settings.platformAdminRoles.includes(role),
  );
  const isAdmin =
    isPlatformAdmin || roles.some((role) => settings.adminRoles.includes(role));
  const isUser =
    isAdmin || roles.some((role) => settings.userRoles.includes(role));
  const name = String(
    payload.name ??
      payload.preferred_username ??
      payload.email ??
      payload.sub ??
      'unknown',
  );
  return {
    kind: isPlatformAdmin ? 'platform-admin' : isAdmin ? 'admin' : 'user',
    name,
    subject: payload.sub ?? null,
    roles,
    isUser,
    isAdmin,
    isPlatformAdmin,
    expiresAt: payload.exp ?? null,
  };
}

export function extractRoles(claim: unknown): string[] {
  if (Array.isArray(claim)) return claim.map(String);
  if (typeof claim === 'string') return claim.split(/[\s,]+/).filter(Boolean);
  return [];
}

export function looksLikeJwt(token: string): boolean {
  return token.split('.').length === 3 && token.startsWith('eyJ');
}

function splitList(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function extractToken(request: AuthenticatedRequest): string | null {
  const header = (name: string): string | undefined => {
    const value = request.headers[name];
    return Array.isArray(value) ? value[0] : value;
  };

  const apiKey = header('x-api-key');
  if (apiKey) return apiKey.trim();

  const authorization = header('authorization');
  if (!authorization) return null;
  const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  return match ? match[1].trim() : null;
}

function secureEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}
