import { RecognizerResult } from './types';

/* ------------------------------------------------------------------------- */
/* Deduplication                                                              */
/* ------------------------------------------------------------------------- */

/**
 * Drop exact duplicates (same type and span), keeping the highest score.
 * Several recognizers can legitimately claim the same span (LLM + NER), and a
 * duplicate must not look like two adjacent entities to the address merger.
 */
export function dedupeResults(results: RecognizerResult[]): RecognizerResult[] {
  const best = new Map<string, RecognizerResult>();
  for (const result of results) {
    const key = `${result.entityType}\u0000${result.start}\u0000${result.end}`;
    const existing = best.get(key);
    if (!existing || result.score > existing.score) best.set(key, result);
  }
  return [...best.values()];
}

/* ------------------------------------------------------------------------- */
/* Overlap resolution                                                         */
/* ------------------------------------------------------------------------- */

/**
 * Keep non-overlapping entities, preferring longer spans then higher scores.
 */
export function removeOverlapping(
  results: RecognizerResult[],
): RecognizerResult[] {
  const sorted = [...results].sort(
    (a, b) =>
      b.end - b.start - (a.end - a.start) ||
      b.score - a.score ||
      a.start - b.start,
  );
  const kept: RecognizerResult[] = [];
  for (const result of sorted) {
    const overlapping = kept.filter(
      (candidate) =>
        result.start < candidate.end && result.end > candidate.start,
    );
    if (!overlapping.length) {
      kept.push({ ...result, metadata: sourcesOf(result) });
      continue;
    }
    // Keep the winner but preserve the provenance of every same-type
    // detector that was fused away.
    for (const winner of overlapping) {
      if (winner.entityType !== result.entityType) continue;
      const existing = sourcesOf(winner);
      const added = sourcesOf(result);
      const merged = [...(existing.sources ?? [])];
      for (const source of added.sources ?? []) {
        if (!merged.some((entry) => entry.recognizer === source.recognizer)) {
          merged.push(source);
        }
      }
      winner.metadata = { ...(winner.metadata ?? {}), sources: merged };
    }
  }
  return kept;
}

/* ------------------------------------------------------------------------- */
/* Allow lists                                                                */
/* ------------------------------------------------------------------------- */

export interface AllowListOptions {
  allowList?: string[];
  entityTypeAllowList?: string[];
  entityKeywordAllowList?: Record<string, string[]>;
}

/**
 * Drop entities the caller asked to keep in clear text.
 *
 * - `allowList` matches the entity's text (case-insensitive).
 * - `entityTypeAllowList` keeps a whole entity type and suppresses every
 *   entity overlapping it (e.g. the URL inside an allowed EMAIL_ADDRESS).
 * - `entityKeywordAllowList` keeps a value only for specific entity types.
 */
export function applyAllowLists(
  results: RecognizerResult[],
  text: string,
  options: AllowListOptions,
): RecognizerResult[] {
  const allowedTerms = new Set(
    (options.allowList ?? [])
      .map((term) => term.trim().toLowerCase())
      .filter(Boolean),
  );
  const allowedTypes = new Set(options.entityTypeAllowList ?? []);
  const allowedKeywords = options.entityKeywordAllowList ?? {};

  const allowedSpans: Array<[number, number]> = [];
  let kept: RecognizerResult[] = [];

  for (const result of results) {
    const value = text.slice(result.start, result.end);
    // A detector span inside an already-issued placeholder (or any allow-listed
    // token) must never be re-anonymized: it would corrupt restoration.
    if (insideAllowedToken(text, result.start, result.end, allowedTerms)) {
      allowedSpans.push([result.start, result.end]);
      continue;
    }
    if (allowedTerms.has(value.trim().toLowerCase())) {
      allowedSpans.push([result.start, result.end]);
      continue;
    }
    if (allowedTypes.has(result.entityType)) {
      allowedSpans.push([result.start, result.end]);
      continue;
    }
    const typeKeywords = allowedKeywords[result.entityType];
    if (typeKeywords && typeKeywords.includes(value)) {
      allowedSpans.push([result.start, result.end]);
      continue;
    }
    kept.push(result);
  }

  if (allowedSpans.length) {
    kept = kept.filter(
      (r) =>
        !allowedSpans.some(([start, end]) => r.start < end && r.end > start),
    );
  }
  return kept;
}

/* ------------------------------------------------------------------------- */
/* PERSON -> LOCATION reclassification                                        */
/* ------------------------------------------------------------------------- */

const LOCATION_CONTEXT_WORDS =
  /\b(?:village|taluka|tehsil|mandal|district|block|subdivision|city|town|nagar|colony|layout|sector|vihar|puram|enclave|kunj|bagh|road|street|marg|lane|chowk|gali|path|avenue|branch|office|station|airport|junction|terminal|address|flat|apartment|tower|building|complex|society|floor|plot|residing|residence|located|situated)\b/i;

export function reclassifyPersonAsLocation(
  results: RecognizerResult[],
  text: string,
): RecognizerResult[] {
  for (const result of results) {
    if (result.entityType !== 'PERSON') continue;
    const window = text.slice(Math.max(0, result.start - 40), result.start);
    if (LOCATION_CONTEXT_WORDS.test(window)) {
      result.entityType = 'LOCATION';
    }
  }
  return results;
}

/* ------------------------------------------------------------------------- */
/* Drop sentence-initial PERSON false positives                               */
/* ------------------------------------------------------------------------- */

const COMMON_NON_NAME_STARTERS = new Set([
  'email',
  'call',
  'text',
  'send',
  'contact',
  'book',
  'update',
  'transfer',
  'pay',
  'check',
  'help',
  'tell',
  'show',
  'find',
  'share',
  'forward',
  'reply',
  'cancel',
  'confirm',
  'verify',
  'register',
  'subscribe',
  'schedule',
  'order',
  'download',
  'upload',
  'submit',
  'apply',
  'request',
  'kindly',
  'remind',
  'hello',
  'hey',
  'hi',
  'thanks',
  'thank',
  'regards',
  'cheers',
  'welcome',
  'greetings',
  'please',
  'sure',
  'okay',
]);

const SENTENCE_END_CHARS = '.!?;:\n\u2014';

function isSentenceInitial(text: string, pos: number): boolean {
  let i = pos - 1;
  while (i >= 0 && text[i] === ' ') i--;
  return i < 0 || SENTENCE_END_CHARS.includes(text[i]);
}

export function filterPersonFalsePositives(
  results: RecognizerResult[],
  text: string,
): RecognizerResult[] {
  return results.filter((r) => {
    if (r.entityType !== 'PERSON') return true;
    const span = text.slice(r.start, r.end);
    if (span.includes(' ')) return true;
    if (!COMMON_NON_NAME_STARTERS.has(span.toLowerCase())) return true;
    return !isSentenceInitial(text, r.start);
  });
}

/* ------------------------------------------------------------------------- */
/* Merge adjacent LOCATION / IN_PIN_CODE entities into ADDRESS                */
/* ------------------------------------------------------------------------- */

const ADDRESS_GLUE_WORDS = new Set([
  'branch',
  'road',
  'street',
  'marg',
  'lane',
  'chowk',
  'nagar',
  'colony',
  'layout',
  'sector',
  'area',
  'vihar',
  'puram',
  'enclave',
  'kunj',
  'bagh',
  'garden',
  'park',
  'avenue',
  'block',
  'phase',
  'extension',
  'ext',
  'east',
  'west',
  'north',
  'south',
  'nr',
  'near',
  'opp',
  'behind',
  'plot',
  'no',
  'number',
  'floor',
  'building',
  'tower',
  'complex',
  'apartment',
  'society',
  'village',
  'taluka',
  'tehsil',
  'mandal',
  'district',
  'city',
  'town',
]);

const MAX_MERGE_GAP = 50;

const ADDRESS_INDICATOR =
  /\b(?:address|residing\s+at|residence|lives?\s+at|located\s+at|situated\s+at|flat|apartment|plot|tower|building)\b/gi;

function isAddressGlue(gap: string): boolean {
  return gap
    .split(/[\s,.]+/)
    .filter(Boolean)
    .every((word) => ADDRESS_GLUE_WORDS.has(word.toLowerCase()));
}

const ADDRESS_INDICATOR_WINDOW = 80;
const UNIT_LABELS = new Set([
  'flat',
  'no',
  'nos',
  'number',
  'house',
  'h',
  'plot',
  'door',
  'd',
  'block',
  'blk',
  'wing',
  'floor',
  'flr',
  'apt',
  'apartment',
  'unit',
  'room',
  'shop',
  'suite',
  'tower',
  'bldg',
  'building',
  'qtr',
  'quarter',
  'survey',
  'sy',
  'gali',
  'ward',
  'sector',
  'phase',
  'stage',
  'cross',
  'main',
  'street',
  'lane',
  'road',
  'opp',
]);
const UNITISH_INDICATORS = new Set([
  'flat',
  'apartment',
  'plot',
  'tower',
  'building',
]);
const UNIT_NUMBER_TOKEN = /^[A-Za-z]{0,2}-?\d{1,5}[A-Za-z]?$/;

/** Last address indicator (with its span) within the window before `pos`. */
function findAddressIndicator(
  text: string,
  pos: number,
): { start: number; end: number; word: string } | null {
  const from = Math.max(0, pos - ADDRESS_INDICATOR_WINDOW);
  const window = text.slice(from, pos);
  let last: { start: number; end: number; word: string } | null = null;
  for (const match of window.matchAll(ADDRESS_INDICATOR)) {
    if (match.index === undefined) continue;
    last = {
      start: from + match.index,
      end: from + match.index + match[0].length,
      word: match[0].toLowerCase(),
    };
  }
  return last;
}

/**
 * Start of the unit designation that opens an address, e.g. the "302" of
 * "Flat 302, …" or the "#12" after "Address: #12". Returns null when what
 * follows the indicator is not a unit label or number.
 */
function unitStartAfterIndicator(
  text: string,
  indicator: { start: number; end: number; word: string },
): number | null {
  const after = text.slice(indicator.end);
  const match = /^[\s:#,.-]*([A-Za-z0-9#/-]+)/.exec(after);
  if (!match) return null;
  const token = match[1];
  const tokenStart = indicator.end + match[0].length - token.length;
  const looksUnit =
    UNIT_LABELS.has(token.toLowerCase()) || UNIT_NUMBER_TOKEN.test(token);
  if (!looksUnit) return null;

  // A sentence break between the indicator and the address means they are
  // unrelated ("… to Flat 302. Rahul lives in Mumbai").
  const gap = text.slice(indicator.start, tokenStart);
  if (/[!?;]/.test(gap) || /\.\s/.test(gap)) return null;

  return UNITISH_INDICATORS.has(indicator.word) ? indicator.start : tokenStart;
}

export function mergeAddressEntities(
  results: RecognizerResult[],
  text: string,
): RecognizerResult[] {
  const mergeable = results
    .filter(
      (r) => r.entityType === 'LOCATION' || r.entityType === 'IN_PIN_CODE',
    )
    .sort((a, b) => a.start - b.start);
  const others = results.filter((r) => !mergeable.includes(r));
  if (!mergeable.length) return results;

  const groups: RecognizerResult[][] = [[mergeable[0]]];
  for (const result of mergeable.slice(1)) {
    const group = groups[groups.length - 1];
    const prev = group[group.length - 1];
    const gap = text.slice(prev.end, result.start);
    const crossesLine = gap.includes('\n');
    const valid =
      gap.length <= MAX_MERGE_GAP &&
      !/[;!?\u2014]/.test(gap) &&
      isAddressGlue(gap) &&
      !crossesLine;
    if (valid) group.push(result);
    else groups.push([result]);
  }

  const merged: RecognizerResult[] = [];
  for (const group of groups) {
    const indicator = findAddressIndicator(text, group[0].start);
    const unitStart = indicator
      ? unitStartAfterIndicator(text, indicator)
      : null;
    const start = unitStart ?? group[0].start;

    if (group.length === 1 && start === group[0].start) {
      merged.push(group[0]);
      continue;
    }
    merged.push({
      entityType: 'ADDRESS',
      start,
      end: group[group.length - 1].end,
      score: Math.min(...group.map((r) => r.score)),
      recognizer: 'AddressMerger',
    });
  }

  return [...others, ...merged];
}

/* ------------------------------------------------------------------------- */
/* PHONE_NUMBER -> IN_BANK_ACCOUNT reclassification                            */
/* ------------------------------------------------------------------------- */

const BARE_ACCOUNT_SHAPED = /^[1-9]\d{8,17}$/;
const MOBILE_WITH_COUNTRY_CODE = /^91[6-9]\d{9}$/;
const ACCOUNT_CUE = /\b(?:a\/c|ac\s*no|acct|account|passbook|beneficiary)\b/i;
const PHONE_CUE =
  /\b(?:mobile|phone|cell|contact|whatsapp|telephone|tel|landline|call|dial|sms|reach|helpline|toll|tollfree|fax)\b/i;
const STRONG_BANK_CUE = /\b(?:ifsc|neft|rtgs|imps|micr|swift)\b/i;

export function reclassifyPhoneAsBankAccount(
  results: RecognizerResult[],
  text: string,
): RecognizerResult[] {
  for (const result of results) {
    if (result.entityType !== 'PHONE_NUMBER') continue;
    const digits = text.slice(result.start, result.end);
    if (
      !BARE_ACCOUNT_SHAPED.test(digits) ||
      MOBILE_WITH_COUNTRY_CODE.test(digits)
    )
      continue;

    const window = text.slice(Math.max(0, result.start - 45), result.start);
    const lastAccount = Math.max(
      ...[...window.matchAll(new RegExp(ACCOUNT_CUE, 'gi'))].map(
        (m) => m.index ?? -1,
      ),
      -1,
    );
    const lastPhone = Math.max(
      ...[...window.matchAll(new RegExp(PHONE_CUE, 'gi'))].map(
        (m) => m.index ?? -1,
      ),
      -1,
    );
    const following = text.slice(result.end, result.end + 30);
    if (lastAccount > lastPhone || STRONG_BANK_CUE.test(following)) {
      result.entityType = 'IN_BANK_ACCOUNT';
    }
  }
  return results;
}

/* ------------------------------------------------------------------------- */
/* NER span clean-up: titles, line breaks, adjacent tokens, initials           */
/* ------------------------------------------------------------------------- */

export const NER_ENTITY_TYPES = new Set(['PERSON', 'LOCATION', 'ORGANIZATION']);

const PERSON_TITLES = new Set([
  // generic
  'mr',
  'mrs',
  'ms',
  'miss',
  'mister',
  'madam',
  'sir',
  // academic / medical
  'dr',
  'doctor',
  'prof',
  'professor',
  // professional
  'er',
  'engr',
  'ca',
  'cs',
  'cma',
  'adv',
  'advocate',
  // Indian honorifics
  'shri',
  'sri',
  'smt',
  'kum',
  'kumari',
  'pt',
  'pandit',
  // services / judiciary / clergy
  'capt',
  'captain',
  'col',
  'colonel',
  'maj',
  'major',
  'lt',
  'gen',
  'brig',
  'justice',
  'hon',
  'honble',
  'rev',
  'fr',
]);

const NON_NAME_TOKENS = new Set([
  'i',
  'my',
  'me',
  'we',
  'our',
  'your',
  'his',
  'her',
  'their',
  'the',
  'a',
  'an',
  'hello',
  'hi',
  'hey',
  'dear',
  'ceo',
  'cto',
  'cfo',
  'coo',
  'vp',
  ...PERSON_TITLES,
]);

const MAX_NAME_TOKENS_ADDED = 2;

const TITLE_ALTERNATION = [...PERSON_TITLES]
  .sort((a, b) => b.length - a.length)
  .map((title) => title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  .join('|');
const TITLE_PREFIX = new RegExp(
  `^(?:(?:${TITLE_ALTERNATION})\\.?[ \\t]+)+`,
  'i',
);
const TITLE_LINE = new RegExp(
  `^(?:(?:${TITLE_ALTERNATION})\\.?[ \\t]*)+\\r?\\n`,
  'i',
);
const TITLE_ONLY = new RegExp(`^(?:${TITLE_ALTERNATION})\\.?$`, 'i');

function precededByTitle(text: string, pos: number): boolean {
  let i = pos;
  while (i > 0 && (text[i - 1] === ' ' || text[i - 1] === '\t')) i--;
  if (i > 0 && text[i - 1] === '.') i--;
  let j = i;
  while (j > 0 && /[A-Za-z]/.test(text[j - 1])) j--;
  return PERSON_TITLES.has(text.slice(j, i).toLowerCase());
}

/**
 * Resolve entities around honorific / professional titles.
 */
export function normalizePersonTitles(
  results: RecognizerResult[],
  text: string,
): RecognizerResult[] {
  const out: RecognizerResult[] = [];
  for (const result of results) {
    const span = text.slice(result.start, result.end);
    if (NER_ENTITY_TYPES.has(result.entityType)) {
      const stripped = span.trim();
      if (!/[\p{L}\p{N}]/u.test(stripped)) continue;
      if (TITLE_ONLY.test(stripped)) continue;
    }
    if (
      result.entityType === 'PERSON' ||
      result.entityType === 'ORGANIZATION'
    ) {
      const match = TITLE_PREFIX.exec(span);
      if (match && match[0].length < span.length) {
        result.start += match[0].length;
        result.entityType = 'PERSON';
        out.push(result);
        continue;
      }
      if (TITLE_LINE.test(span)) {
        result.entityType = 'PERSON';
        out.push(result);
        continue;
      }
      if (
        result.entityType !== 'PERSON' &&
        precededByTitle(text, result.start)
      ) {
        result.entityType = 'PERSON';
      }
    }
    out.push(result);
  }
  return out;
}

/**
 * Split NER spans that run across a line break into one span per line.
 */
export function splitAtLineBreaks(
  results: RecognizerResult[],
  text: string,
  allowList?: string[],
): RecognizerResult[] {
  const allowed = new Set(allowList ?? []);
  const out: RecognizerResult[] = [];
  for (const result of results) {
    const span = text.slice(result.start, result.end);
    if (!NER_ENTITY_TYPES.has(result.entityType) || !span.includes('\n')) {
      out.push(result);
      continue;
    }
    let pos = result.start;
    for (const piece of span.split('\n')) {
      const start = pos + (piece.length - piece.trimStart().length);
      const end = pos + piece.trimEnd().length;
      pos += piece.length + 1;
      const fragment = text.slice(start, end);
      if (allowed.has(fragment) || !/[\p{L}\p{N}]/u.test(fragment)) continue;
      out.push({ ...result, start, end });
    }
  }
  return out;
}

/**
 * Extend NER PERSON spans left over adjacent capitalised name tokens.
 */
export function mergeAdjacentPersonTokens(
  results: RecognizerResult[],
  text: string,
): RecognizerResult[] {
  for (const result of results) {
    if (result.entityType !== 'PERSON') continue;
    const span = text.slice(result.start, result.end);
    if (span === span.toUpperCase() && /[A-Z]/.test(span)) continue;

    let newStart = result.start;
    let added = 0;
    while (added < MAX_NAME_TOKENS_ADDED) {
      if (newStart < 2 || text[newStart - 1] !== ' ') break;
      const spaceIndex = newStart - 1;
      let k = spaceIndex - 1;
      while (k >= 0 && /[A-Za-z]/.test(text[k])) k--;
      const tokenStart = k + 1;
      const token = text.slice(tokenStart, spaceIndex);
      if (
        token.length < 2 ||
        !/^[A-Z]/.test(token) ||
        !/^[A-Za-z]+$/.test(token)
      )
        break;
      if (NON_NAME_TOKENS.has(token.toLowerCase())) break;
      if (tokenStart > 0 && text[tokenStart - 1] !== ' ') break;
      let m = tokenStart - 1;
      while (m >= 0 && text[m] === ' ') m--;
      if (m < 0 || SENTENCE_END_CHARS.includes(text[m])) break;
      newStart = tokenStart;
      added++;
    }
    result.start = newStart;
  }
  return results;
}

const INITIALS_SPAN = /^(?:[A-Za-z]\.\s*){1,4}$/;

const COMMON_CAPITALIZED_WORDS = new Set([
  'next',
  'last',
  'this',
  'that',
  'the',
  'a',
  'an',
  'my',
  'our',
  'your',
  'his',
  'her',
  'their',
  'please',
  'kindly',
  'thanks',
  'regards',
  'sir',
  'madam',
  'mr',
  'mrs',
  'ms',
  'dr',
  'is',
  'was',
  'has',
  'had',
  'will',
  'would',
  'can',
  'could',
  'should',
  'may',
  'might',
  'must',
  'from',
  'to',
  'for',
  'with',
  'and',
  'or',
  'but',
  'if',
  'then',
  'when',
  'where',
  'while',
  'after',
  'before',
  'today',
  'tomorrow',
  'yesterday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
  'january',
  'february',
  'march',
  'april',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
  'account',
  'bank',
  'branch',
  'road',
  'street',
  'nagar',
  'india',
  'mumbai',
  'delhi',
  'bangalore',
  'bengaluru',
  'pune',
  'chennai',
  'kolkata',
  'hyderabad',
]);

/**
 * Extend an initials-only PERSON span right over the following surname.
 */
export function extendPersonOverInitials(
  results: RecognizerResult[],
  text: string,
): RecognizerResult[] {
  for (const result of results) {
    if (result.entityType !== 'PERSON') continue;
    if (!INITIALS_SPAN.test(text.slice(result.start, result.end))) continue;

    let newEnd = result.end;
    let added = 0;
    let initials = 0;
    while (added < MAX_NAME_TOKENS_ADDED) {
      if (newEnd >= text.length || text[newEnd] !== ' ') break;
      const tokenStart = newEnd + 1;
      if (
        initials < 4 &&
        tokenStart + 1 < text.length &&
        /[A-Z]/.test(text[tokenStart]) &&
        text[tokenStart + 1] === '.'
      ) {
        newEnd = tokenStart + 2;
        initials++;
        continue;
      }
      let k = tokenStart;
      while (k < text.length && /[A-Za-z]/.test(text[k])) k++;
      const token = text.slice(tokenStart, k);
      if (token.length < 2 || !/^[A-Z]/.test(token)) break;
      const lowered = token.toLowerCase();
      if (NON_NAME_TOKENS.has(lowered) || COMMON_CAPITALIZED_WORDS.has(lowered))
        break;
      newEnd = k;
      added++;
    }
    result.end = newEnd;
  }
  return results;
}

/** Normalize a result's provenance into metadata.sources. */
export function sourcesOf(result: RecognizerResult): {
  sources: Array<{
    recognizer: string;
    score: number;
    model?: string;
    revision?: string;
  }>;
} {
  const existing = result.metadata?.sources;
  if (Array.isArray(existing) && existing.length) {
    return {
      sources: existing as Array<{
        recognizer: string;
        score: number;
        model?: string;
        revision?: string;
      }>,
    };
  }
  return {
    sources: [
      {
        recognizer: result.recognizer,
        score: result.score,
        ...(typeof result.metadata?.model === 'string'
          ? { model: result.metadata.model }
          : {}),
        ...(typeof result.metadata?.revision === 'string'
          ? { revision: result.metadata.revision }
          : {}),
      },
    ],
  };
}

/** True when [start,end) lies inside an occurrence of an allow-listed token. */
function insideAllowedToken(
  text: string,
  start: number,
  end: number,
  allowedTerms: Set<string>,
): boolean {
  if (!allowedTerms.size) return false;
  const open = text.lastIndexOf('{{', start);
  if (open < 0) return false;
  const close = text.indexOf('}}', end);
  if (close < 0) return false;
  return allowedTerms.has(
    text
      .slice(open, close + 2)
      .trim()
      .toLowerCase(),
  );
}
