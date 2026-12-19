/**
 * Structural diff between two policy documents.
 *
 * Objects are compared key by key (added/removed/changed paths). Arrays and
 * scalars are compared as whole values: a policy list change is reported at
 * the list path, which is what an administrator needs to review anyway.
 */

export interface PolicyChange {
  path: string;
  kind: 'added' | 'removed' | 'changed';
  from?: unknown;
  to?: unknown;
}

export function diffPolicyDocuments(
  from: unknown,
  to: unknown,
  base = '',
): PolicyChange[] {
  const changes: PolicyChange[] = [];
  if (isPlainObject(from) && isPlainObject(to)) {
    const keys = new Set([...Object.keys(from), ...Object.keys(to)]);
    for (const key of [...keys].sort()) {
      const path = base ? `${base}.${key}` : key;
      if (!(key in from)) {
        changes.push({ path, kind: 'added', to: to[key] });
      } else if (!(key in to)) {
        changes.push({ path, kind: 'removed', from: from[key] });
      } else {
        changes.push(...diffPolicyDocuments(from[key], to[key], path));
      }
    }
    return changes;
  }
  if (JSON.stringify(from) !== JSON.stringify(to)) {
    changes.push({ path: base, kind: 'changed', from, to });
  }
  return changes;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
