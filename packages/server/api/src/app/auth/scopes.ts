/**
 * API-key permission scopes.
 *
 * `*` is the legacy full-access scope. A key with only specific scopes is
 * deny-by-default: it may call an endpoint only when that endpoint declares
 * one of the scopes it holds.
 */
export const API_KEY_SCOPES = [
  '*',
  'pii:process',
  'proxy:use',
  'admin',
] as const;

export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

export function scopedKeyMayAccess(
  scopes: string[] | undefined,
  required: string[],
): boolean {
  const granted = scopes ?? [];
  if (granted.includes('*')) return true;
  if (!required.length) return false;
  return required.some((scope) => granted.includes(scope));
}
