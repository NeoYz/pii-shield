/**
 * Conservative safety checks for administrator-supplied regular expressions.
 *
 * JavaScript's RegExp has no execution timeout, so a catastrophic pattern can
 * block the event loop indefinitely. Static rejection of the well-known
 * exponential shapes is the primary defence; the recognizer runtime also
 * enforces a wall-clock budget between matches as a secondary control.
 *
 * The analyzer is intentionally conservative but not naive: `(?:\.\d+)+` is
 * safe because every repetition is anchored by a literal dot, while `(a+)+`
 * and `(a|aa)+` are classic exponential shapes and are rejected.
 */

export class UnsafeRegexError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeRegexError';
  }
}

export interface RegexLimits {
  maxLength: number;
  maxGroups: number;
}

export const DEFAULT_REGEX_LIMITS: RegexLimits = {
  maxLength: 1_000,
  maxGroups: 50,
};

interface Atom {
  token: string;
  /** A group atom is unbounded when it contains an unbounded quantifier. */
  unbounded: boolean;
  ambiguous?: boolean;
}

interface GroupFrame {
  firstAtom: Atom | null;
  currentAltFirst: Atom | null;
  lastAtom: Atom | null;
  quantifiedAtoms: Set<string>;
  altFirstTokens: Set<string>;
  ambiguousAlternation: boolean;
  hasUnbounded: boolean;
}

function newFrame(): GroupFrame {
  return {
    firstAtom: null,
    currentAltFirst: null,
    lastAtom: null,
    quantifiedAtoms: new Set(),
    altFirstTokens: new Set(),
    ambiguousAlternation: false,
    hasUnbounded: false,
  };
}

/**
 * Throw when `source` is too long, too deeply grouped, or contains a nested
 * quantifier / quantified ambiguous alternation (the classic ReDoS shapes).
 */
export function assertSafeRegex(
  source: string,
  limits: RegexLimits = DEFAULT_REGEX_LIMITS,
): void {
  if (typeof source !== 'string' || source.length === 0) {
    throw new UnsafeRegexError(
      'Regular expression must be a non-empty string.',
    );
  }
  if (source.length > limits.maxLength) {
    throw new UnsafeRegexError(
      `Regular expression is ${source.length} characters (limit ${limits.maxLength}).`,
    );
  }

  const stack: GroupFrame[] = [newFrame()];
  let groups = 0;
  let inClass = false;
  let classStart = -1;

  const pushAtom = (atom: Atom): void => {
    const frame = stack[stack.length - 1];
    if (!frame.firstAtom) frame.firstAtom = atom;
    if (!frame.currentAltFirst) frame.currentAltFirst = atom;
    frame.lastAtom = atom;
  };

  for (let i = 0; i < source.length; i++) {
    const char = source[i];

    if (char === '\\') {
      const next = source[i + 1] ?? '';
      if (/[1-9]/.test(next) || next === 'k') {
        throw new UnsafeRegexError(
          'Backreferences are not allowed in custom recognizers.',
        );
      }
      // Unicode property escapes span `\p{...}`.
      if ((next === 'p' || next === 'P') && source[i + 2] === '{') {
        const close = source.indexOf('}', i + 3);
        const token = source.slice(i, close < 0 ? i + 3 : close + 1);
        pushAtom({ token, unbounded: false });
        i = close < 0 ? i + 1 : close;
        continue;
      }
      pushAtom({ token: `\\${next}`, unbounded: false });
      i += 1;
      continue;
    }

    if (inClass) {
      if (char === ']') {
        inClass = false;
        pushAtom({ token: source.slice(classStart, i + 1), unbounded: false });
      }
      continue;
    }
    if (char === '[') {
      inClass = true;
      classStart = i;
      continue;
    }

    if (char === '(') {
      groups += 1;
      if (groups > limits.maxGroups) {
        throw new UnsafeRegexError(
          `Regular expression has more than ${limits.maxGroups} groups.`,
        );
      }
      stack.push(newFrame());
      if (source[i + 1] === '?') {
        // Skip `?:`, `?=`, `?!`, `?<=`, `?<!`, `?<name>`.
        const marker = source[i + 2];
        if (marker === '<' && source[i + 3] !== '=' && source[i + 3] !== '!') {
          const close = source.indexOf('>', i + 3);
          i = close < 0 ? i + 2 : close;
        } else {
          i += 1 + (marker === '<' ? 2 : 0);
        }
      }
      continue;
    }

    if (char === ')') {
      if (stack.length > 1) {
        const frame = stack.pop() as GroupFrame;
        if (
          frame.currentAltFirst &&
          frame.altFirstTokens.has(frame.currentAltFirst.token)
        ) {
          frame.ambiguousAlternation = true;
        }
        const atom: Atom = {
          token: `group:${groups}`,
          unbounded: frame.hasUnbounded,
          ambiguous: frame.ambiguousAlternation,
        };
        const quantifier = quantifierAt(source, i + 1);
        if (quantifier !== 'none') {
          if (quantifier === 'unbounded') {
            if (frame.ambiguousAlternation) {
              throw new UnsafeRegexError(
                'Quantified alternation with overlapping alternatives can cause catastrophic backtracking.',
              );
            }
            if (
              frame.firstAtom &&
              frame.quantifiedAtoms.has(frame.firstAtom.token)
            ) {
              throw new UnsafeRegexError(
                'Nested quantifier can cause catastrophic backtracking.',
              );
            }
            atom.unbounded = true;
          }
          // Consume the quantifier (and lazy modifier) so the generic
          // handling below does not evaluate it a second time.
          i += 1;
          if (source[i + 1] === '?') i += 1;
        }
        pushAtom(atom);
        if (atom.unbounded) {
          stack[stack.length - 1].hasUnbounded = true;
        }
      }
      continue;
    }

    if (char === '|') {
      const frame = stack[stack.length - 1];
      if (frame.currentAltFirst) {
        if (frame.altFirstTokens.has(frame.currentAltFirst.token)) {
          frame.ambiguousAlternation = true;
        }
        frame.altFirstTokens.add(frame.currentAltFirst.token);
      }
      frame.currentAltFirst = null;
      frame.lastAtom = null;
      continue;
    }

    if (char === '*' || char === '+' || char === '{' || char === '?') {
      const kind = quantifierAt(source, i);
      if (kind === 'bounded') {
        // `?` is optional, `{n,m}` is bounded: no exponential growth alone.
        continue;
      }
      const frame = stack[stack.length - 1];
      const atom = frame.lastAtom;
      if (!atom) continue;
      if (atom.unbounded) {
        throw new UnsafeRegexError(
          'Nested quantifier can cause catastrophic backtracking.',
        );
      }
      if (atom.ambiguous) {
        throw new UnsafeRegexError(
          'Quantified alternation with overlapping alternatives can cause catastrophic backtracking.',
        );
      }
      frame.quantifiedAtoms.add(atom.token);
      frame.hasUnbounded = true;
      if (source[i + 1] === '?') i += 1; // lazy modifier
      continue;
    }

    // Any other character is a literal atom.
    pushAtom({ token: char, unbounded: false });
  }
}

/**
 * Classify the quantifier at `index`: `'unbounded'` (`*`, `+`, `{n,}`),
 * `'bounded'` (`?`, `{n}`, `{n,m}`) or `'none'`.
 */
function quantifierAt(
  source: string,
  index: number,
): 'unbounded' | 'bounded' | 'none' {
  const char = source[index];
  if (char === '*' || char === '+') return 'unbounded';
  if (char === '?') return 'bounded';
  if (char !== '{') return 'none';
  const close = source.indexOf('}', index);
  if (close < 0) return 'none';
  const body = source.slice(index + 1, close);
  if (!/^\d+(,\d*)?$/.test(body)) return 'none';
  return body.endsWith(',') ? 'unbounded' : 'bounded';
}
