export type PrincipalKind =
  'anonymous' | 'user' | 'admin' | 'platform-admin' | 'service';

export interface Principal {
  kind: PrincipalKind;
  name: string;
  /** Token subject (opaque user/service id). */
  subject?: string | null;
  /** All roles found in the token (or API-key role). */
  roles: string[];
  isUser: boolean;
  isAdmin: boolean;
  isPlatformAdmin: boolean;
  /** Access-token expiry, Unix seconds. */
  expiresAt?: number | null;
  /** Application an API key is bound to (null = unbound). */
  appId?: string | null;
  /** API-key scopes; undefined for user tokens. */
  scopes?: string[];
  /** Tenant fixed by an application-scoped API key. */
  projectId?: string | null;
}

export interface AuthenticatedRequest {
  headers: Record<string, string | string[] | undefined>;
  principal?: Principal;
}
