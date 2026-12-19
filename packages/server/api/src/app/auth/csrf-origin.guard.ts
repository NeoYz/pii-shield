import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { parseCookies, REFRESH_COOKIE } from '../helper/cookies';
import { corsOriginList } from '../config/security-config';

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

interface RequestLike {
  method: string;
  headers: Record<string, string | string[] | undefined>;
}

/**
 * CSRF defence in depth for cookie-authenticated state changes.
 *
 * The refresh cookie is `HttpOnly; SameSite=Lax`, which already blocks
 * cross-site POSTs in modern browsers. For unsafe requests that actually
 * carry the cookie, additionally require an `Origin` (or `Referer`) matching
 * the configured CORS allow-list. Requests without the cookie (bearer/body
 * token) are not CSRF-able and pass through.
 */
@Injectable()
export class CsrfOriginGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<RequestLike>();
    if (!UNSAFE_METHODS.has(request.method.toUpperCase())) return true;

    const cookies = parseCookies(header(request.headers, 'cookie'));
    if (!cookies[REFRESH_COOKIE]) return true;

    const allowed = trustedOrigins(
      corsOriginList(this.config.get<string>('CORS_ORIGIN')).join(','),
    );
    const origin = requestOrigin(request.headers);
    if (!origin || !allowed.has(origin)) {
      throw new ForbiddenException('Cross-origin request rejected.');
    }
    return true;
  }
}

export function trustedOrigins(corsOrigin: string): Set<string> {
  return new Set(
    corsOrigin
      .split(',')
      .map((entry) => normalizeOrigin(entry))
      .filter((entry): entry is string => Boolean(entry)),
  );
}

export function requestOrigin(
  headers: Record<string, string | string[] | undefined>,
): string | null {
  const origin = header(headers, 'origin');
  if (origin) return origin === 'null' ? null : normalizeOrigin(origin);
  const referer = header(headers, 'referer');
  return referer ? normalizeOrigin(referer) : null;
}

export function normalizeOrigin(value: string): string | null {
  try {
    return new URL(value.trim()).origin.toLowerCase();
  } catch {
    return null;
  }
}

function header(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
}
