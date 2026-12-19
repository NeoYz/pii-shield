import { runInNewContext } from 'node:vm';
import { TenantContext } from '../tenant-context';

/**
 * Hard execution limits for administrator-supplied regular expressions.
 *
 * JavaScript's RegExp cannot be interrupted from the same thread. A wall
 * clock checked *between* matches is not a hard timeout: one catastrophic
 * `exec` never returns to the check. Instead, untrusted patterns run inside a
 * throwaway V8 context with `vm`'s watchdog timeout, which terminates the
 * script (including the regex engine) and leaves the process usable.
 *
 * The engine is synchronous, so executions are naturally serialized per
 * process; the per-project budget prevents one tenant from spending the whole
 * process's regex time.
 */

export class RegexBudgetExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RegexBudgetExceededError';
  }
}

export class RegexHardTimeoutError extends RegexBudgetExceededError {
  constructor(message: string) {
    super(message);
    this.name = 'RegexHardTimeoutError';
  }
}

export class RegexInputTooLargeError extends RegexBudgetExceededError {
  constructor(message: string) {
    super(message);
    this.name = 'RegexInputTooLargeError';
  }
}

export function regexHardTimeoutMs(): number {
  const value = Number(process.env.REGEX_HARD_TIMEOUT_MS);
  return Number.isFinite(value) && value > 0 ? value : 100;
}

export function regexMaxInputLength(): number {
  const value = Number(process.env.REGEX_MAX_INPUT_LENGTH);
  return Number.isFinite(value) && value > 0 ? value : 1_000_000;
}

export function regexProjectBudgetMs(): number {
  const value = Number(process.env.REGEX_PROJECT_BUDGET_MS);
  return Number.isFinite(value) && value > 0 ? value : 2_000;
}

export interface SafeMatch {
  value: string;
  index: number;
}

/**
 * Match `regex` globally against `text` under a hard V8 timeout.
 * Returns every match; throws RegexHardTimeoutError when the watchdog fires.
 */
export function safeMatchAll(
  regex: RegExp,
  text: string,
  options: { timeoutMs?: number } = {},
): SafeMatch[] {
  const maxInput = regexMaxInputLength();
  if (text.length > maxInput) {
    throw new RegexInputTooLargeError(
      `Input is ${text.length} characters (limit ${maxInput}) for an untrusted pattern.`,
    );
  }
  const timeoutMs = options.timeoutMs ?? regexHardTimeoutMs();
  const started = performance.now();
  try {
    const raw = runInNewContext(
      `(() => {
         const re = new RegExp(source, flags);
         const out = [];
         let match;
         while ((match = re.exec(text)) !== null) {
           out.push([match[0], match.index]);
           if (match[0] === '') re.lastIndex += 1;
           if (out.length > 100000) break;
         }
         return out;
       })()`,
      { text, source: regex.source, flags: withGlobal(regex.flags) },
      { timeout: timeoutMs },
    ) as Array<[string, number]>;
    // Copy into this realm's array (vm results use the isolated realm).
    return Array.from(raw, ([value, index]) => ({ value, index }));
  } catch (cause) {
    if ((cause as Error)?.message?.includes('Script execution timed out')) {
      throw new RegexHardTimeoutError(
        `Untrusted pattern exceeded its ${timeoutMs}ms hard execution limit.`,
      );
    }
    throw cause;
  } finally {
    chargeProjectBudget(performance.now() - started);
  }
}

function withGlobal(flags: string): string {
  return flags.includes('g') ? flags : `${flags}g`;
}

const projectUsage = new Map<string, { windowStart: number; spent: number }>();
const WINDOW_MS = 60_000;

/**
 * Charge one execution to the active project's sliding window. Throws when
 * the project exceeded its budget, so one tenant cannot monopolize regex
 * execution.
 */
export function chargeProjectBudget(
  elapsedMs: number,
  projectId: string = new TenantContext().projectId,
): void {
  const now = Date.now();
  let entry = projectUsage.get(projectId);
  if (!entry || now - entry.windowStart >= WINDOW_MS) {
    entry = { windowStart: now, spent: 0 };
    projectUsage.set(projectId, entry);
  }
  entry.spent += elapsedMs;
  const limit = regexProjectBudgetMs();
  if (entry.spent > limit) {
    throw new RegexBudgetExceededError(
      `Project regex budget exceeded (${Math.round(entry.spent)}ms of ${limit}ms per minute).`,
    );
  }
}

/** Test helper: clear per-project usage. */
export function resetProjectRegexBudget(): void {
  projectUsage.clear();
}
