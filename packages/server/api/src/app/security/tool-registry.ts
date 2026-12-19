import { ForbiddenException } from '@nestjs/common';
import { Principal } from '../auth/principal';
import { destinationApproved } from './destination-policy';

/**
 * Trusted tool registry and schema-aware disclosure policy.
 *
 * A tool name produced by a model is untrusted input. PII may only be
 * restored for a tool that an administrator registered, for the destination
 * and principal that registration names, at explicitly permitted argument
 * paths and entity types. The default is deny.
 *
 * Configuration (`TRUSTED_TOOLS`, JSON array):
 *
 *   [{
 *     "name": "crm.lookup",
 *     "server": "crm-mcp",
 *     "destination": "https://crm.internal/api",
 *     "allowedEntityTypes": ["EMAIL_ADDRESS", "PHONE_NUMBER"],
 *     "argumentPaths": ["$.email", "$.contact.phone"],
 *     "requireApproval": false,
 *     "allowedApps": ["<app-id>"],
 *     "allowedRoles": ["user"]
 *   }]
 *
 * The legacy `TOOL_RESTORE_ALLOWLIST` is still honoured for compatibility,
 * but is equivalent to trusting every path and entity type for those names -
 * prefer the registry.
 */

export interface TrustedTool {
  name: string;
  server?: string;
  destination?: string;
  /** `*` = every entity type. Default: none. */
  allowedEntityTypes: string[];
  /** `$`-rooted paths; `*` matches one segment, `**` any suffix. */
  argumentPaths: string[];
  requireApproval: boolean;
  allowedApps?: string[];
  allowedRoles?: string[];
  /** Minimal JSON-schema subset validated before restoration. */
  argumentSchema?: Record<string, unknown>;
  legacy?: boolean;
}

export interface ToolDisclosureRequest {
  toolName: string;
  /** MCP server identity asserted by the host, when available. */
  serverId?: string;
  /** Destination asserted by the host, when available. */
  destination?: string;
  appId?: string;
  principal?: Principal;
  arguments: unknown;
  /** Effective policy's tool destination allow-list (narrows further). */
  policyToolDestinations?: string[];
}

export interface ToolDisclosureDecision {
  allowed: boolean;
  reason: string;
  restorePaths: string[];
  allowedEntityTypes: string[];
  tool?: TrustedTool;
}

export class ToolDisclosurePolicy {
  private readonly tools: TrustedTool[];

  constructor(tools: TrustedTool[]) {
    this.tools = tools;
  }

  static fromConfig(config: {
    get<T = string>(key: string): T | undefined;
  }): ToolDisclosurePolicy {
    const tools: TrustedTool[] = [];
    const raw = config.get<string>('TRUSTED_TOOLS');
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) {
        throw new Error('TRUSTED_TOOLS must be a JSON array.');
      }
      parsed.forEach((entry, index) => {
        const item = entry as Partial<TrustedTool>;
        if (!item?.name) {
          throw new Error(`TRUSTED_TOOLS[${index}] requires a name.`);
        }
        tools.push({
          name: String(item.name),
          server: item.server ? String(item.server) : undefined,
          destination: item.destination ? String(item.destination) : undefined,
          allowedEntityTypes: Array.isArray(item.allowedEntityTypes)
            ? item.allowedEntityTypes.map(String)
            : [],
          argumentPaths: Array.isArray(item.argumentPaths)
            ? item.argumentPaths.map(String)
            : ['$'],
          requireApproval: item.requireApproval === true,
          allowedApps: Array.isArray(item.allowedApps)
            ? item.allowedApps.map(String)
            : undefined,
          allowedRoles: Array.isArray(item.allowedRoles)
            ? item.allowedRoles.map(String)
            : undefined,
          argumentSchema: item.argumentSchema,
        });
      });
    }
    const legacy = (config.get<string>('TOOL_RESTORE_ALLOWLIST') ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
    for (const name of legacy) {
      if (tools.some((tool) => tool.name === name)) continue;
      tools.push({
        name,
        allowedEntityTypes: ['*'],
        argumentPaths: ['$**'],
        requireApproval: false,
        legacy: true,
      });
    }
    return new ToolDisclosurePolicy(tools);
  }

  names(): string[] {
    return this.tools.map((tool) => tool.name);
  }

  evaluate(request: ToolDisclosureRequest): ToolDisclosureDecision {
    const deny = (reason: string): ToolDisclosureDecision => ({
      allowed: false,
      reason,
      restorePaths: [],
      allowedEntityTypes: [],
    });

    const matches = this.tools.filter((tool) => tool.name === request.toolName);
    if (!matches.length) return deny('unknown-tool');
    if (matches.length > 1) return deny('ambiguous-tool-identity');
    const tool = matches[0];

    if (
      request.policyToolDestinations !== undefined &&
      !request.policyToolDestinations.includes(request.toolName)
    ) {
      return deny('tool-not-approved-by-policy');
    }

    if (request.serverId && tool.server) {
      if (request.serverId !== tool.server) return deny('server-mismatch');
    } else if (request.serverId && !tool.server) {
      return deny('unregistered-server');
    }
    if (request.destination) {
      if (!tool.destination || request.destination !== tool.destination) {
        return deny('destination-mismatch');
      }
    }
    if (
      tool.destination &&
      !destinationApproved(request.policyToolDestinations, tool.destination)
    ) {
      return deny('destination-not-approved-by-policy');
    }
    if (tool.allowedApps && !tool.allowedApps.includes(request.appId ?? '')) {
      return deny('application-not-allowed');
    }
    if (tool.allowedRoles) {
      const roles = request.principal?.roles ?? [];
      if (!roles.some((role) => tool.allowedRoles?.includes(role))) {
        return deny('principal-not-allowed');
      }
    }
    if (tool.requireApproval) return deny('user-approval-required');
    if (!tool.allowedEntityTypes.length) return deny('no-entity-types');
    if (!tool.argumentPaths.length) return deny('no-argument-paths');

    if (tool.argumentSchema) {
      const parsed = parseArguments(request.arguments);
      if (parsed.ok && !matchesSchema(parsed.value, tool.argumentSchema)) {
        return deny('argument-schema-mismatch');
      }
    }

    return {
      allowed: true,
      reason: tool.legacy ? 'legacy-allowlist' : 'trusted-tool',
      restorePaths: tool.argumentPaths,
      allowedEntityTypes: tool.allowedEntityTypes,
      tool,
    };
  }

  /**
   * Restore only authorized tokens at authorized paths. Everything else is
   * returned untouched - malformed arguments are never restored.
   */
  restore(
    raw: string,
    decision: ToolDisclosureDecision,
    restore: (text: string, entityType: string) => string | null,
  ): unknown {
    if (!decision.allowed) {
      throw new ForbiddenException(
        'Tool argument restoration is not authorized.',
      );
    }
    const parsed = parseArguments(raw);
    if (!parsed.ok) {
      // Do not transform an opaque string: a partial restore would leak PII
      // outside the schema the administrator approved.
      return raw;
    }
    return walk(parsed.value, '$', (value, path) => {
      if (!matchesAnyPath(path, decision.restorePaths)) return value;
      return replaceTokens(value, decision.allowedEntityTypes, restore);
    });
  }
}

interface ParsedArguments {
  ok: true;
  value: unknown;
}

interface InvalidArguments {
  ok: false;
}

function parseArguments(raw: unknown): ParsedArguments | InvalidArguments {
  if (typeof raw === 'string') {
    try {
      return { ok: true, value: JSON.parse(raw) as unknown };
    } catch {
      return { ok: false };
    }
  }
  if (raw && typeof raw === 'object') return { ok: true, value: raw };
  return { ok: false };
}

/** Walk a parsed JSON value, invoking the callback for every leaf. */
function walk(
  value: unknown,
  path: string,
  visit: (value: unknown, path: string) => unknown,
): unknown {
  if (Array.isArray(value)) {
    return value.map((item, index) => walk(item, `${path}[${index}]`, visit));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [
        key,
        walk(child, `${path}.${key}`, visit),
      ]),
    );
  }
  return visit(value, path);
}

function pathSegments(path: string): string[] {
  return path
    .replace(/^\$/, '')
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .filter(Boolean);
}

/** `*` matches one segment, `**` matches any suffix. */
export function matchesPath(path: string, pattern: string): boolean {
  const value = pathSegments(path);
  const expected = pathSegments(pattern);
  const match = (vi: number, pi: number): boolean => {
    if (pi === expected.length) return vi === value.length;
    const token = expected[pi];
    if (token === '**') return true;
    if (vi === value.length) return false;
    if (token === '*' || token === value[vi]) return match(vi + 1, pi + 1);
    return false;
  };
  return match(0, 0);
}

function matchesAnyPath(path: string, patterns: string[]): boolean {
  return patterns.some((pattern) => matchesPath(path, pattern));
}

const PLACEHOLDER = /^\{\{(.*)\}\}$/;

/** Entity type encoded in a placeholder (`{{PII_ns_TYPE_1}}` / `{{TYPE_1}}`). */
export function placeholderEntityType(token: string): string | null {
  const match = PLACEHOLDER.exec(token.trim());
  if (!match) return null;
  const parts = match[1].split('_');
  if (parts[0] === 'PII' && parts.length > 2) parts.splice(0, 2);
  const last = parts[parts.length - 1];
  if (!/^\d+$/.test(last) || parts.length < 2) return null;
  return parts.slice(0, -1).join('_');
}

function replaceTokens(
  value: unknown,
  allowedEntityTypes: string[],
  restore: (text: string, entityType: string) => string | null,
): unknown {
  if (typeof value !== 'string') return value;
  // Exact-token replacement, single pass: a restored value is never rescanned.
  return value.replace(/\{\{[^{}]+\}\}/g, (token) => {
    const entityType = placeholderEntityType(token);
    if (!entityType) return token;
    if (
      !allowedEntityTypes.includes('*') &&
      !allowedEntityTypes.includes(entityType)
    ) {
      return token;
    }
    return restore(token, entityType) ?? token;
  });
}

/** Small JSON-schema subset: type/object/properties/required/items/enum. */
export function matchesSchema(
  value: unknown,
  schema: Record<string, unknown>,
): boolean {
  const type = schema.type;
  if (typeof type === 'string') {
    const actual = Array.isArray(value)
      ? 'array'
      : value === null
        ? 'null'
        : typeof value;
    if (type === 'integer' ? !Number.isInteger(value) : actual !== type) {
      return false;
    }
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return false;
  if (schema.type === 'object' && value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const required = Array.isArray(schema.required)
      ? schema.required.map(String)
      : [];
    for (const key of required) {
      if (!(key in record)) return false;
    }
    const properties = (schema.properties ?? {}) as Record<
      string,
      Record<string, unknown>
    >;
    for (const [key, child] of Object.entries(record)) {
      const childSchema = properties[key];
      if (childSchema && !matchesSchema(child, childSchema)) return false;
    }
  }
  if (schema.type === 'array' && Array.isArray(value) && schema.items) {
    return value.every((item) =>
      matchesSchema(item, schema.items as Record<string, unknown>),
    );
  }
  return true;
}
