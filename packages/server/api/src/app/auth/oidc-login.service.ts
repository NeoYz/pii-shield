import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createRemoteJWKSet, jwtVerify, JWTPayload } from 'jose';
import { UsersRepository } from '../users/users.repository';
import { User } from '../users/users.models';
import { AuditService } from '../audit/audit.service';
import {
  AuthSession,
  LocalAuthService,
  RequestMeta,
} from './local-auth.service';

interface OidcDiscovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  end_session_endpoint?: string;
}

export interface OidcUiConfig {
  enabled: boolean;
  issuer?: string;
  clientId?: string;
  authorizationEndpoint?: string;
  scopes?: string;
  redirectUri?: string;
}

export interface OidcExchangeInput {
  code: string;
  codeVerifier: string;
  redirectUri: string;
}

/**
 * Authorization Code + PKCE sign-in for the admin console.
 *
 * The browser generates the PKCE verifier/challenge and redirects to the IdP.
 * On the callback, the code + verifier are exchanged here (server-side, so a
 * client secret can be used), the id_token is verified against the issuer
 * JWKS, the user is provisioned by email, and PII Shield issues its own
 * access/refresh tokens.
 */
@Injectable()
export class OidcLoginService {
  private discoveryCache?: Promise<OidcDiscovery>;
  private jwks?: ReturnType<typeof createRemoteJWKSet>;

  fetchImpl: typeof fetch = fetch;

  constructor(
    private readonly config: ConfigService,
    private readonly users: UsersRepository,
    private readonly localAuth: LocalAuthService,
    private readonly audit: AuditService,
  ) {}

  get issuer(): string | null {
    const issuer = this.config
      .get<string>('OIDC_ISSUER_URL')
      ?.replace(/\/$/, '');
    return issuer || null;
  }

  get clientId(): string | null {
    return this.config.get<string>('OIDC_CLIENT_ID') || null;
  }

  get redirectUri(): string {
    return (
      this.config.get<string>('OIDC_UI_REDIRECT_URI') ??
      'http://localhost:5173/auth/callback'
    );
  }

  get scopes(): string {
    return this.config.get<string>('OIDC_UI_SCOPES') ?? 'openid profile email';
  }

  async uiConfig(): Promise<OidcUiConfig> {
    if (!this.issuer || !this.clientId) return { enabled: false };
    try {
      const discovery = await this.discovery(this.issuer);
      return {
        enabled: true,
        issuer: this.issuer,
        clientId: this.clientId,
        authorizationEndpoint: discovery.authorization_endpoint,
        scopes: this.scopes,
        redirectUri: this.redirectUri,
      };
    } catch {
      return { enabled: false };
    }
  }

  async exchange(
    input: OidcExchangeInput,
    meta: RequestMeta,
  ): Promise<AuthSession> {
    if (!this.issuer || !this.clientId) {
      throw new UnauthorizedException('OIDC is not configured.');
    }
    const discovery = await this.discovery(this.issuer);

    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code: input.code,
      redirect_uri: input.redirectUri,
      client_id: this.clientId,
      code_verifier: input.codeVerifier,
    });
    const clientSecret = this.config.get<string>('OIDC_CLIENT_SECRET');
    if (clientSecret) body.set('client_secret', clientSecret);

    const response = await this.fetchImpl(discovery.token_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!response.ok) {
      throw new UnauthorizedException(
        `OIDC token exchange failed (${response.status}).`,
      );
    }
    const tokens = (await response.json()) as { id_token?: string };
    if (!tokens.id_token) {
      throw new UnauthorizedException(
        'OIDC provider did not return an id_token.',
      );
    }

    const claims = await this.verifyIdToken(tokens.id_token, discovery);
    const user = this.resolveUser(claims);
    this.audit.record(
      'AUTH_SIGNED_IN',
      user.id,
      user.email,
      { via: 'oidc' },
      user.email,
    );
    return this.localAuth.issueSessionForUser(user, meta);
  }

  private async discovery(issuer: string): Promise<OidcDiscovery> {
    if (!this.discoveryCache) {
      this.discoveryCache = (async () => {
        const response = await this.fetchImpl(
          `${issuer}/.well-known/openid-configuration`,
        );
        if (!response.ok)
          throw new Error(`OIDC discovery failed (${response.status})`);
        return (await response.json()) as OidcDiscovery;
      })();
    }
    return this.discoveryCache;
  }

  private async verifyIdToken(
    idToken: string,
    discovery: OidcDiscovery,
  ): Promise<JWTPayload> {
    if (!this.jwks) this.jwks = createRemoteJWKSet(new URL(discovery.jwks_uri));
    const { payload } = await jwtVerify(idToken, this.jwks, {
      issuer: discovery.issuer,
      audience: this.clientId ?? undefined,
    });
    return payload;
  }

  private resolveUser(claims: JWTPayload): User {
    const email = String(
      claims.email ??
        claims.preferred_username ??
        `${claims.sub ?? 'sso-user'}@${new URL(this.issuer ?? 'http://sso').hostname}`,
    ).toLowerCase();
    const existing = this.users.findByEmail(email);
    if (existing) return existing;

    const roles = extractRoles(
      claims[this.config.get<string>('OIDC_ROLES_CLAIM') ?? 'roles'],
    );
    const platformAdminRoles = splitList(
      this.config.get<string>('AUTH_PLATFORM_ADMIN_ROLES') ?? 'platform-admin',
    );
    const adminRoles = splitList(
      this.config.get<string>('AUTH_ADMIN_ROLES') ?? 'admin',
    );
    const role = roles.some((item) => platformAdminRoles.includes(item))
      ? 'platform-admin'
      : roles.some((item) => adminRoles.includes(item))
        ? 'admin'
        : 'user';

    return this.users.create({
      email,
      name: String(claims.name ?? claims.preferred_username ?? email),
      passwordHash: null,
      role,
      status: 'active',
    });
  }
}

function extractRoles(claim: unknown): string[] {
  if (Array.isArray(claim)) return claim.map(String);
  if (typeof claim === 'string') return claim.split(/[\s,]+/).filter(Boolean);
  return [];
}

function splitList(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}
