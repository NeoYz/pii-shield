/**
 * Which OCR/detection languages the person has on. English stays on;
 * optional packs such as Hindi are toggled in Settings and stored locally.
 */

const STORAGE_KEY = 'privacy-redact.languages';

/** Optional language packs the settings screen can turn on. English is always included. */
export const OPTIONAL_LANGUAGES = [
  {
    id: 'fa',
    label: 'Persian',
    detail:
      'Persian text and labels. Loads an extra OCR model on the next scan.',
  },

];

/** Default: English and Persian. */
export function defaultLanguagePrefs() {
  return { en: true, fa: true };
}

/** Keep known flags only. English cannot be turned off. */
export function normalizeLanguagePrefs(raw) {
  const prefs = defaultLanguagePrefs();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return prefs;
  for (const { id } of OPTIONAL_LANGUAGES) {
    if (typeof raw[id] === 'boolean') prefs[id] = raw[id];
  }
  prefs.en = true;
  return prefs;
}

/** Read saved language flags. Missing storage means English only. */
export function loadLanguagePrefs(storage) {
  const store = storage ?? globalThis.localStorage;
  try {
    const raw = store?.getItem(STORAGE_KEY);
    if (!raw) return defaultLanguagePrefs();
    return normalizeLanguagePrefs(JSON.parse(raw));
  } catch {
    return defaultLanguagePrefs();
  }
}

/** Persist language flags. Returns the normalized set even if the write fails. */
export function saveLanguagePrefs(prefs, storage) {
  const clean = normalizeLanguagePrefs(prefs);
  const store = storage ?? globalThis.localStorage;
  try {
    store?.setItem(STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Private mode or a full quota. The in-memory set still applies this session.
  }
  return clean;
}

/** Pack ids for createDetector, always starting with English. */
export function languagesFromPrefs(prefs) {
  const on = normalizeLanguagePrefs(prefs);
  const ids = ['en'];
  for (const { id } of OPTIONAL_LANGUAGES) {
    if (on[id]) ids.push(id);
  }
  return ids;
}

/** Build prefs from a host languages list such as ['en', 'hi']. */
export function prefsFromLanguages(list) {
  const prefs = defaultLanguagePrefs();
  if (!Array.isArray(list)) return prefs;
  const ids = new Set(
    list
      .map((entry) => (typeof entry === 'string' ? entry : entry?.id))
      .filter(Boolean),
  );
  for (const { id } of OPTIONAL_LANGUAGES) prefs[id] = ids.has(id);
  prefs.en = true;
  return prefs;
}
