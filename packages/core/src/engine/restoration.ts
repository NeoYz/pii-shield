/**
 * Exact-token, non-recursive restoration.
 *
 * A naive `text.split(token).join(value)` loop is recursive: when a restored
 * value itself contains another token (a person literally named
 * `{{EMAIL_ADDRESS_1}}`, or an attacker-supplied value) the second pass
 * replaces it again, leaking data or corrupting the text. A trie-based
 * single pass emits each replacement verbatim and never rescans it.
 */

interface TrieNode {
  children: Map<string, TrieNode>;
  replacement?: string;
}

function newNode(): TrieNode {
  return { children: new Map() };
}

export type ExactRestorer = (text: string) => string;

/**
 * Build a restorer for one mapping. Later sources must already be merged by
 * the caller with the intended precedence. Longest token wins on overlap.
 */
export function createExactRestorer(
  mapping: Record<string, string> | undefined,
): ExactRestorer {
  const root = newNode();
  for (const [token, value] of Object.entries(mapping ?? {})) {
    if (!token) continue;
    let node = root;
    for (const char of token) {
      let next = node.children.get(char);
      if (!next) {
        next = newNode();
        node.children.set(char, next);
      }
      node = next;
    }
    if (node.replacement === undefined) node.replacement = value;
  }

  return (text: string): string => {
    let output = '';
    let index = 0;
    while (index < text.length) {
      let node = root;
      let cursor = index;
      let matchEnd = -1;
      let matchValue: string | undefined;
      while (cursor < text.length) {
        const char = String.fromCodePoint(text.codePointAt(cursor) as number);
        const next = node.children.get(char);
        if (!next) break;
        node = next;
        cursor += char.length;
        if (node.replacement !== undefined) {
          matchEnd = cursor;
          matchValue = node.replacement;
        }
      }
      if (matchEnd >= 0 && matchValue !== undefined) {
        output += matchValue;
        index = matchEnd;
      } else {
        const char = String.fromCodePoint(text.codePointAt(index) as number);
        output += char;
        index += char.length;
      }
    }
    return output;
  };
}

/** Merge mappings with first-wins precedence, then restore in one pass. */
export function mergeMappings(
  ...mappings: Array<Record<string, string> | undefined>
): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const mapping of mappings) {
    for (const [key, value] of Object.entries(mapping ?? {})) {
      if (merged[key] === undefined) merged[key] = value;
    }
  }
  return merged;
}
