const BLOCKED_HOSTNAMES = new Set([
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

const BLOCKED_PROTOCOLS = new Set(['file:', 'gopher:', 'ftp:', 'data:']);

/**
 * Reject outbound URLs that can reach cloud metadata services or use
 * non-HTTP protocols. Private/loopback addresses stay allowed on purpose:
 * local Ollama / vLLM and the Presidio sidecar are legitimate targets.
 */
export function assertSafeOutboundUrl(rawUrl: string, label = 'URL'): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(`${label} is not a valid URL: ${rawUrl}`);
  }
  if (
    BLOCKED_PROTOCOLS.has(url.protocol) ||
    !['http:', 'https:'].includes(url.protocol)
  ) {
    throw new Error(`${label} must be http(s), got ${url.protocol}`);
  }
  const host = url.hostname.toLowerCase();
  if (BLOCKED_HOSTNAMES.has(host)) {
    throw new Error(`${label} points to a metadata host: ${host}`);
  }
  if (host === '169.254.169.254' || host.startsWith('169.254.')) {
    throw new Error(
      `${label} points to a link-local/metadata address: ${host}`,
    );
  }
  if (host === '::1' || host === '[::1]') {
    return url;
  }
  if (host === '0.0.0.0') {
    throw new Error(`${label} points to 0.0.0.0`);
  }
  return url;
}
