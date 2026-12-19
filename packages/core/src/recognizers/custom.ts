import { readFileSync } from 'node:fs';
import { load as loadYaml } from 'js-yaml';
import { PatternRecognizer } from './pattern-recognizer';
import { Recognizer } from '../engine/types';
import { assertSafeRegex } from './regex-safety';

export interface CustomPatternConfig {
  name?: string;
  regex: string;
  score?: number;
}

export interface CustomRecognizerConfig {
  name: string;
  supported_entity: string;
  supported_language?: string;
  patterns: CustomPatternConfig[];
  context?: string[];
  /** Regex flags bitmask (2 = IGNORECASE, 8 = MULTILINE, 16 = DOTALL). */
  global_regex_flags?: number;
  /** Optional context-boosted score, defaults to 0.85. */
  context_score?: number;
}

export interface CustomRecognizersFile {
  global_allow_list?: string[];
  recognizers?: CustomRecognizerConfig[];
}

export interface LoadedCustomRecognizers {
  globalAllowList: string[];
  recognizers: Recognizer[];
}

/**
 * Load user-defined regex recognizers from a YAML file.
 *
 * A missing or invalid file yields no custom recognizers (the built-in
 * registry is unaffected); the error is logged rather than thrown so the
 * service still starts.
 */
export function loadCustomRecognizerConfig(
  path: string,
): LoadedCustomRecognizers {
  let parsed: CustomRecognizersFile;
  try {
    parsed = (loadYaml(readFileSync(path, 'utf8')) ??
      {}) as CustomRecognizersFile;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn(
        `Failed to load custom recognizers from ${path}: ${String(cause)}`,
      );
    }
    return { globalAllowList: [], recognizers: [] };
  }

  const globalAllowList = Array.isArray(parsed.global_allow_list)
    ? parsed.global_allow_list.map(String)
    : [];

  const recognizers: Recognizer[] = [];
  for (const entry of parsed.recognizers ?? []) {
    if (!entry?.supported_entity || !Array.isArray(entry.patterns)) continue;
    try {
      recognizers.push(buildCustomRecognizer(entry));
    } catch (cause) {
      console.warn(
        `Skipping custom recognizer ${entry.name ?? entry.supported_entity}: ${String(cause)}`,
      );
    }
  }

  return { globalAllowList, recognizers };
}

/** Build one PatternRecognizer from a YAML/database definition. */
export function buildCustomRecognizer(
  entry: CustomRecognizerConfig,
): Recognizer {
  const flags = regexFlags(entry.global_regex_flags);
  const patterns = entry.patterns.map((pattern, index) => {
    assertSafeRegex(pattern.regex);
    return {
      name: pattern.name ?? `pattern_${index}`,
      regex: new RegExp(pattern.regex, flags),
      score: pattern.score ?? 0.5,
    };
  });
  return new PatternRecognizer(
    entry.name ?? `${entry.supported_entity}CustomRecognizer`,
    entry.supported_entity,
    patterns,
    entry.context ?? [],
    { contextScore: entry.context_score ?? 0.85, isolated: true },
  );
}

function regexFlags(bitmask?: number): string {
  // Presidio's default is DOTALL | MULTILINE | IGNORECASE (26).
  const mask = bitmask ?? 26;
  let flags = '';
  if (mask & 2) flags += 'i';
  if (mask & 8) flags += 'm';
  if (mask & 16) flags += 's';
  return flags;
}
