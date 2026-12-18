/**
 * Validates language packs before they are compiled into a detector.
 */

const KNOWN_LABEL_KEYS = new Set([
  'aadhaar',
  'pan',
  'ssn',
  'phone',
  'account',
  'dob',
  'card',
  'email',
  'address',
  'secret',
]);

/** Escape a literal so it is safe inside a RegExp source. */
export function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Both NFC and NFD forms of a label, so composed and decomposed Devanagari match.
 * Document text is never normalized; only the pattern lists both forms.
 */
export function labelForms(label) {
  const nfc = label.normalize('NFC');
  const nfd = label.normalize('NFD');
  return nfc === nfd ? [nfc] : [nfc, nfd];
}

/** Reject unknown or malformed language packs with a named field. */
export function validateLanguagePack(pack, at = 'language pack') {
  if (!pack || typeof pack !== 'object' || Array.isArray(pack)) {
    throw new TypeError(`${at}: must be an object`);
  }
  if (pack.schema !== 1) throw new TypeError(`${at}: schema must be 1`);
  if (typeof pack.id !== 'string' || !/^[a-z]{2,8}$/.test(pack.id)) {
    throw new TypeError(`${at}: id must be a lowercase language tag`);
  }
  if (
    !Array.isArray(pack.scripts) ||
    !pack.scripts.length ||
    pack.scripts.some((s) => typeof s !== 'string')
  ) {
    throw new TypeError(
      `${at} (${pack.id}): scripts must be a non-empty string list`,
    );
  }
  if (!Array.isArray(pack.ocr) || pack.ocr.some((c) => typeof c !== 'string')) {
    throw new TypeError(
      `${at} (${pack.id}): ocr must be a list of Tesseract codes`,
    );
  }
  if (pack.digits != null) {
    if (typeof pack.digits !== 'object' || Array.isArray(pack.digits)) {
      throw new TypeError(`${at} (${pack.id}): digits must be an object`);
    }
    for (const [from, to] of Object.entries(pack.digits)) {
      if (from.length !== 1 || String(to).length !== 1) {
        throw new TypeError(
          `${at} (${pack.id}): each digits entry must be one UTF-16 code unit`,
        );
      }
    }
  }
  if (pack.labels != null) {
    if (typeof pack.labels !== 'object' || Array.isArray(pack.labels)) {
      throw new TypeError(`${at} (${pack.id}): labels must be an object`);
    }
    for (const [cat, list] of Object.entries(pack.labels)) {
      if (!KNOWN_LABEL_KEYS.has(cat))
        throw new TypeError(
          `${at} (${pack.id}): unknown label category "${cat}"`,
        );
      if (
        !Array.isArray(list) ||
        list.some((w) => typeof w !== 'string' || w.length < 2)
      ) {
        throw new TypeError(
          `${at} (${pack.id}): labels.${cat} entries must be strings of at least 2 characters`,
        );
      }
    }
  }
  for (const field of ['labelSuffixes', 'postalLabels', 'addressCues']) {
    const list = pack[field];
    if (list == null) continue;
    if (
      !Array.isArray(list) ||
      list.some((w) => typeof w !== 'string' || !w.length)
    ) {
      throw new TypeError(
        `${at} (${pack.id}): ${field} must be a list of non-empty strings`,
      );
    }
  }
  if (pack.places != null) {
    if (typeof pack.places !== 'object' || Array.isArray(pack.places)) {
      throw new TypeError(`${at} (${pack.id}): places must be an object`);
    }
    for (const [region, list] of Object.entries(pack.places)) {
      if (
        !Array.isArray(list) ||
        list.some((w) => typeof w !== 'string' || !w.length)
      ) {
        throw new TypeError(
          `${at} (${pack.id}): places.${region} must be a list of non-empty strings`,
        );
      }
    }
  }
  return pack;
}
