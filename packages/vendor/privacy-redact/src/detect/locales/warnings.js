/**
 * Coverage warnings when input may be in a script the scope does not cover.
 */

/** Unicode script name for a code point, or null when not a letter. */
function scriptOf(cp) {
  try {
    const u = String.fromCodePoint(cp);
    if (!/\p{L}/u.test(u)) return null;
    // Common scripts we care about for warnings. Latin is covered by 'en'.
    if (/\p{Script=Devanagari}/u.test(u)) return 'Devanagari';
    if (/\p{Script=Latin}/u.test(u)) return 'Latin';
    if (/\p{Script=Arabic}/u.test(u)) return 'Arabic';
    if (/\p{Script=Han}/u.test(u)) return 'Han';
    if (/\p{Script=Hiragana}/u.test(u) || /\p{Script=Katakana}/u.test(u))
      return 'Japanese';
    if (/\p{Script=Thai}/u.test(u)) return 'Thai';
    if (/\p{Script=Cyrillic}/u.test(u)) return 'Cyrillic';
    return 'Other';
  } catch {
    return null;
  }
}

/**
 * When the text has at least 20 letters in a script no scoped language lists,
 * report uncovered-script. Does not include document text in the warning.
 */
export function scriptWarnings(text, coveredScripts) {
  const covered = new Set(coveredScripts);
  const counts = Object.create(null);
  for (const ch of text) {
    const s = scriptOf(ch.codePointAt(0));
    if (!s) continue;
    counts[s] = (counts[s] || 0) + 1;
  }
  const warnings = [];
  for (const [script, n] of Object.entries(counts)) {
    if (n < 20) continue;
    if (covered.has(script)) continue;
    warnings.push({ code: 'uncovered-script', script });
  }
  return warnings;
}

/**
 * When more than half the OCR words on a page were dropped by the confidence
 * filter, the page may be in an unloaded language.
 */
export function lowConfidencePageWarning(pageIndex, kept, dropped) {
  const total = kept + dropped;
  if (total < 4) return null;
  if (dropped <= total / 2) return null;
  return { code: 'low-confidence-page', page: pageIndex };
}
