/**
 * Offset encodings differ between runtimes:
 *
 * - JavaScript strings are indexed in UTF-16 code units (an emoji is 2).
 * - Python (Presidio, spaCy, transformers) indexes Unicode code points.
 *
 * The engine works on JavaScript strings, so every offset coming from the
 * Python sidecar is converted before it is used. Transformers.js runs in
 * JavaScript and already returns UTF-16 offsets, which are verified against
 * the original text instead of being converted again.
 */

/** Convert a Unicode code-point index to a UTF-16 code-unit index. */
export function codePointToUtf16Index(
  text: string,
  codePointIndex: number,
): number {
  if (codePointIndex <= 0) return 0;
  let codePoints = 0;
  let index = 0;
  while (index < text.length && codePoints < codePointIndex) {
    const code = text.codePointAt(index) as number;
    index += code > 0xffff ? 2 : 1;
    codePoints += 1;
  }
  return index;
}

/** Convert a UTF-16 code-unit index to a Unicode code-point index. */
export function utf16ToCodePointIndex(
  text: string,
  utf16Index: number,
): number {
  const bounded = Math.max(0, Math.min(utf16Index, text.length));
  let codePoints = 0;
  let index = 0;
  while (index < bounded) {
    const code = text.codePointAt(index) as number;
    index += code > 0xffff ? 2 : 1;
    codePoints += 1;
  }
  return codePoints;
}

/** Convert a Python-style span to a JavaScript span, clamped to the text. */
export function codePointSpanToUtf16(
  text: string,
  start: number,
  end: number,
): { start: number; end: number } {
  const utf16Start = codePointToUtf16Index(text, start);
  const utf16End = Math.max(utf16Start, codePointToUtf16Index(text, end));
  return { start: utf16Start, end: utf16End };
}
