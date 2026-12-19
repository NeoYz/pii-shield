/**
 * Destination decisions combining operator configuration with the effective
 * privacy policy. Both must allow a destination: policy can only narrow.
 */

/** Tool arguments may be restored only when both sources permit the tool. */
export function toolRestoreAllowed(
  configuredAllowlist: string[],
  policyDestinations: string[] | undefined,
  toolName: string,
): boolean {
  const configured = configuredAllowlist.some(
    (entry) => entry === '*' || entry === toolName,
  );
  if (!configured) return false;
  if (policyDestinations === undefined) return true;
  return policyDestinations.includes(toolName);
}

/**
 * Upstream egress is allowed when no policy restricts it, or when the URL
 * origin (or the full URL) is explicitly approved. `*` approves everything.
 */
export function destinationApproved(
  policyApproved: string[] | undefined,
  url: string,
): boolean {
  if (policyApproved === undefined) return true;
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    return false;
  }
  return policyApproved.some(
    (entry) => entry === '*' || entry === origin || entry === url,
  );
}
