import { promises as dns } from 'node:dns';
import { isIP } from 'node:net';

/**
 * Explicit egress policy for every configurable outbound destination
 * (LLM providers, NER backends, document assets, tool destinations).
 *
 * - only http/https, no credentials, no fragments
 * - hostnames resolve to public addresses unless the administrator approved
 *   the host (or enabled private networks for a self-hosted deployment)
 * - cloud metadata, loopback, private, link-local and multicast ranges are
 *   denied by default
 * - callers must also disable automatic redirects: a redirect to a denied
 *   address would otherwise bypass this check
 *
 * DNS is re-resolved at check time, but the connection resolves again later;
 * pinning the address requires a custom dispatcher. Network-level policy
 * (Kubernetes NetworkPolicy, firewall) is the defense in depth for that
 * residual TOCTOU window.
 */

export interface EgressSettings {
  /** Administrator explicitly approved private destinations. */
  allowPrivate: boolean;
  /** Exact hosts or `*.suffix` wildcards approved by the administrator. */
  allowedHosts: string[];
  production: boolean;
  /** Injectable for tests. */
  resolve?: (hostname: string) => Promise<string[]>;
}

const METADATA_IPS = new Set([
  '169.254.169.254', // AWS/GCP/Azure/OpenStack
  '169.254.170.2', // AWS ECS task metadata
  '100.100.100.200', // Alibaba Cloud
  '192.0.0.192', // Oracle Cloud
  'fd00:ec2::254', // AWS IPv6
]);

export class EgressPolicy {
  private readonly allowPrivate: boolean;
  private readonly allowedHosts: string[];
  private readonly production: boolean;
  private readonly resolve: (hostname: string) => Promise<string[]>;

  constructor(settings: EgressSettings) {
    this.allowPrivate = settings.allowPrivate;
    this.allowedHosts = settings.allowedHosts.map((host) =>
      host.trim().toLowerCase(),
    );
    this.production = settings.production;
    this.resolve =
      settings.resolve ??
      (async (hostname) => {
        const records = await dns.lookup(hostname, {
          all: true,
          verbatim: true,
        });
        return records.map((record) => record.address);
      });
  }

  static fromConfig(config: {
    get<T = string>(key: string): T | undefined;
  }): EgressPolicy {
    const production = config.get<string>('PII_SHIELD_ENV') === 'production';
    const rawAllowPrivate = config.get<string>('EGRESS_ALLOW_PRIVATE');
    return new EgressPolicy({
      // Development convenience only; production requires an explicit flag.
      allowPrivate: rawAllowPrivate ? rawAllowPrivate === 'true' : !production,
      allowedHosts: (config.get<string>('EGRESS_ALLOWED_HOSTS') ?? '')
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean),
      production,
    });
  }

  /** Syntax-only validation (safe at startup). */
  validateUrl(raw: string | URL): URL {
    let url: URL;
    try {
      url = raw instanceof URL ? raw : new URL(raw);
    } catch {
      throw new EgressDeniedError('Destination is not a valid URL.');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new EgressDeniedError(
        `Destination scheme '${url.protocol}' is not allowed.`,
      );
    }
    if (url.username || url.password) {
      throw new EgressDeniedError(
        'Destination URLs must not embed credentials.',
      );
    }
    if (url.hash) {
      throw new EgressDeniedError('Destination URLs must not have fragments.');
    }
    return url;
  }

  /** Synchronous address check (IP literals and resolved addresses). */
  assertAddressAllowed(address: string, hostname?: string): void {
    if (hostname && this.hostApproved(hostname)) return;
    if (this.allowPrivate) return;
    if (blockedAddress(address)) {
      throw new EgressDeniedError(
        `Destination '${hostname ?? address}' resolves to a non-public address.`,
      );
    }
  }

  /**
   * Full check used right before an outbound request. Unresolvable hosts are
   * denied in production (fail closed) and tolerated in development.
   */
  async assertDestination(raw: string | URL): Promise<URL> {
    const url = this.validateUrl(raw);
    const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (this.hostApproved(hostname)) return url;
    if (isIP(hostname)) {
      this.assertAddressAllowed(hostname, hostname);
      return url;
    }
    let addresses: string[];
    try {
      addresses = await this.resolve(hostname);
    } catch {
      if (this.production) {
        throw new EgressDeniedError(
          `Destination host '${hostname}' could not be resolved.`,
        );
      }
      return url;
    }
    if (!addresses.length) {
      if (this.production) {
        throw new EgressDeniedError(
          `Destination host '${hostname}' resolved to no addresses.`,
        );
      }
      return url;
    }
    for (const address of addresses) {
      this.assertAddressAllowed(address, hostname);
    }
    return url;
  }

  hostApproved(hostname: string): boolean {
    const host = hostname.toLowerCase();
    return this.allowedHosts.some((entry) =>
      entry.startsWith('*.')
        ? host.endsWith(entry.slice(1)) && host !== entry.slice(2)
        : host === entry,
    );
  }
}

export class EgressDeniedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EgressDeniedError';
  }
}

/** True for loopback, private, link-local, CGNAT, metadata and similar. */
export function blockedAddress(address: string): boolean {
  const normalized = address.toLowerCase().replace(/%.*$/, '');
  if (METADATA_IPS.has(normalized)) return true;
  const version = isIP(normalized);
  if (version === 4) return blockedIpv4(normalized);
  if (version === 6) return blockedIpv6(normalized);
  // Unknown syntax is not trusted.
  return true;
}

function blockedIpv4(address: string): boolean {
  const octets = address.split('.').map(Number);
  if (
    octets.length !== 4 ||
    octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)
  ) {
    return true;
  }
  const [a, b] = octets;
  return (
    a === 0 || // "this" network
    a === 10 || // private
    a === 127 || // loopback
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // link-local / metadata
    (a === 172 && b >= 16 && b <= 31) || // private
    (a === 192 && b === 0) || // IETF protocol assignments
    (a === 192 && b === 168) || // private
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    a >= 224 // multicast + reserved + broadcast
  );
}

function blockedIpv6(address: string): boolean {
  const groups = expandIpv6(address);
  if (!groups) return true;
  const [first, second] = groups;
  // :: and ::1
  if (groups.every((group) => group === 0)) return true;
  if (groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1) {
    return true;
  }
  // IPv4-mapped ::ffff:0:0/96 and IPv4-compatible ::/96
  const isMapped =
    groups.slice(0, 5).every((group) => group === 0) &&
    (groups[5] === 0xffff || groups[5] === 0);
  if (isMapped) {
    const ipv4 = `${groups[6] >> 8}.${groups[6] & 0xff}.${groups[7] >> 8}.${groups[7] & 0xff}`;
    return blockedIpv4(ipv4);
  }
  // fc00::/7 unique local
  if ((first & 0xfe00) === 0xfc00) return true;
  // fe80::/10 link-local
  if ((first & 0xffc0) === 0xfe80) return true;
  // ff00::/8 multicast
  if ((first & 0xff00) === 0xff00) return true;
  // 2001:db8::/32 documentation (not a real destination)
  if (first === 0x2001 && second === 0x0db8) return true;
  return false;
}

/** Expand an IPv6 address into eight 16-bit groups (null when invalid). */
export function expandIpv6(address: string): number[] | null {
  let input = address;
  if (!input.includes(':')) return null;
  // Trailing dotted IPv4 (::ffff:10.0.0.1).
  const dotted = input.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const parts = dotted[2].split('.').map(Number);
    if (parts.some((part) => part < 0 || part > 255)) return null;
    input = `${dotted[1]}${((parts[0] << 8) | parts[1]).toString(16)}:${((parts[2] << 8) | parts[3]).toString(16)}`;
  }
  const halves = input.split('::');
  if (halves.length > 2) return null;
  const parse = (part: string): number[] =>
    part
      .split(':')
      .filter((token) => token.length > 0)
      .map((token) => Number.parseInt(token, 16))
      .map((value) =>
        Number.isFinite(value) && value >= 0 && value <= 0xffff ? value : NaN,
      );
  const left = parse(halves[0] ?? '');
  const right = halves.length === 2 ? parse(halves[1] ?? '') : [];
  if ([...left, ...right].some((group) => Number.isNaN(group))) return null;
  if (halves.length === 2) {
    const missing = 8 - left.length - right.length;
    if (missing < 1) return null;
    return [...left, ...Array(missing).fill(0), ...right];
  }
  return left.length === 8 ? left : null;
}
