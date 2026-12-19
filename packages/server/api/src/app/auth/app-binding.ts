import { ForbiddenException } from '@nestjs/common';
import { Principal } from './principal';

/**
 * Resolve the application id for a request, enforcing API-key binding.
 *
 * An unbound key keeps the caller-supplied header. A key bound to an
 * application may only act for that application: a conflicting header is
 * rejected, and a missing header is filled from the binding.
 */
export function authorizedAppId(
  principal: Principal | undefined,
  requested?: string,
): string | undefined {
  const bound = principal?.appId ?? null;
  if (!bound) return requested;
  if (requested && requested !== bound) {
    throw new ForbiddenException(
      'API key is bound to a different application.',
    );
  }
  return bound;
}
