import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import { Principal } from './principal';

export const IS_PUBLIC_KEY = 'isPublic';
export const REQUIRED_ROLE_KEY = 'requiredRole';
export const PROJECT_ROLE_KEY = 'projectRole';
export const REQUIRED_SCOPES_KEY = 'requiredScopes';

export type RequiredRole =
  'authenticated' | 'user' | 'admin' | 'platform-admin';

export type ProjectRoleRequirement = 'member' | 'admin';

/** Mark a route as reachable without authentication. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);

/** Route needs any valid principal, without a role check. */
export const RequireAuthenticated = () =>
  SetMetadata(REQUIRED_ROLE_KEY, 'authenticated' as RequiredRole);

/** Route needs a user (data plane). This is also the default. */
export const RequireUser = () =>
  SetMetadata(REQUIRED_ROLE_KEY, 'user' as RequiredRole);

/** Route needs an admin (management plane). */
export const RequireAdmin = () =>
  SetMetadata(REQUIRED_ROLE_KEY, 'admin' as RequiredRole);

/** Route needs a platform (super) admin - cloud / EE platform settings. */
export const RequirePlatformAdmin = () =>
  SetMetadata(REQUIRED_ROLE_KEY, 'platform-admin' as RequiredRole);

/** Inject the authenticated principal into a handler parameter. */
export const CurrentPrincipal = createParamDecorator(
  (_data: unknown, context: ExecutionContext): Principal => {
    const request = context.switchToHttp().getRequest();
    return request.principal as Principal;
  },
);

/** Minimum role in the active project (owner > admin > member). Enforced by TenantInterceptor. */
export const RequireProjectRole = (role: ProjectRoleRequirement) =>
  SetMetadata(PROJECT_ROLE_KEY, role);

/**
 * Endpoint scopes for API keys. A key with `*` always passes; a key with
 * specific scopes is deny-by-default and needs one of the listed scopes.
 */
export const RequireScopes = (...scopes: string[]) =>
  SetMetadata(REQUIRED_SCOPES_KEY, scopes);
