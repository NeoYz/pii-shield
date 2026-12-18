/**
 * Which OCR words to keep. Pure so it can be tested in Node.
 * A Hindi label read at low confidence is kept so the value after it is still found.
 */

/** Map native digits then test for digit or @. */
function hasSecretChar(text, digitMap) {
  let s = text;
  if (digitMap && Object.keys(digitMap).length) {
    s = '';
    for (const ch of text) s += digitMap[ch] ?? ch;
  }
  return /[\d@]/.test(s);
}

/**
 * Keep a word when confidence is high enough, it looks like a secret character,
 * or it starts a known label in the current scope.
 */
export function keepOcrWord(
  word,
  { minConfidence = 45, digitMap = null, labelStarters = [] } = {},
) {
  const text = word?.text?.trim();
  if (!text) return false;
  if ((word.confidence ?? 0) >= minConfidence) return true;
  if (hasSecretChar(text, digitMap)) return true;
  const lower = text.toLowerCase();
  for (const label of labelStarters) {
    if (!label) continue;
    if (text.startsWith(label) || lower.startsWith(label.toLowerCase()))
      return true;
  }
  return false;
}
