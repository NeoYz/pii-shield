/**
 * Pure text pattern detection. No DOM, no dependencies – runs in Node for tests.
 *
 * `findSensitive(text, enabledTypes)` returns [{ type, start, end, confidence }]
 * where start/end are character offsets into `text` (end exclusive).
 *
 * Locale packs and scopes live under `./locales/`. The top-level functions use
 * the default scope (English + US/CA/GB/IN). Hosts that need Hindi call createDetector.
 */
export { luhn, verhoeff } from './locales/checksums.js';
export {
  CATEGORIES,
  TEXT_TYPES,
  createDetector,
  defaultDetector,
} from './locales/createDetector.js';
export { DEFAULT_SCOPE, SHIPPED_OCR_CODES } from './locales/scope.js';

import { defaultDetector } from './locales/createDetector.js';

/**
 * @param {string} text
 * @param {Iterable<string>} [enabled] category ids to look for (default: all text types)
 * @returns {{type:string,start:number,end:number,confidence:number}[]}
 */
export function findSensitive(text, enabled) {
  return defaultDetector.findSensitive(text, enabled);
}
