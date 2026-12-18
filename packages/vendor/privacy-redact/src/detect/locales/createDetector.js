/**
 * Builds a detector for one region/language scope. Rules are compiled once.
 */
import en from './packs/en.js';
import { REGION_PACKS } from './packs/regions.js';
import { DEFAULT_SCOPE, normalizeScopeInput } from './scope.js';
import { validateLanguagePack } from './validate.js';
import { compileRules, mergeDigitMaps, applyDigitMap } from './compile.js';
import { scriptWarnings } from './warnings.js';

// Persian language pack (host addition).
const fa = {
  schema: 1,
  id: 'fa',
  scripts: ['Arabic'],
  ocr: ['fas'],
  digits: {
    '۰': '0',
    '۱': '1',
    '۲': '2',
    '۳': '3',
    '۴': '4',
    '۵': '5',
    '۶': '6',
    '۷': '7',
    '۸': '8',
    '۹': '9',
    '٠': '0',
    '١': '1',
    '٢': '2',
    '٣': '3',
    '٤': '4',
    '٥': '5',
    '٦': '6',
    '٧': '7',
    '٨': '8',
    '٩': '9',
  },
  labelSuffixes: ['شماره', 'کد', 'شناسه', 'کارت'],
  labels: {
    ssn: ['کد ملی', 'کدملی', 'شماره ملی', 'شناسه ملی', 'National ID', 'Melli'],
    phone: ['موبایل', 'تلفن', 'همراه', 'شماره تماس', 'Tel'],
    account: ['حساب', 'شبا', 'حساب بانکی', 'شماره حساب', 'IBAN'],
    pan: ['کد اقتصادی', 'شناسه مالیاتی'],
    dob: ['تاریخ تولد', 'تولد', 'DOB'],
    secret: ['رمز', 'پسورد', 'توکن', 'کلید'],
    card: ['کارت'],
    email: ['ایمیل'],
    address: ['آدرس', 'نشانی'],
  },
  postalLabels: ['کد پستی', 'پستی'],
  addressCues: ['واحد', 'طبقه', 'بلوک', 'خیابان', 'کوچه', 'پلاک'],
  places: {},
};

const LANGUAGE_PACKS = { en, fa };

export const CATEGORIES = {
  card: { label: 'Credit cards', icon: '💳', regions: [] },
  ssn: { label: 'SSN / national ID', icon: '🪪', regions: ['US', 'CA', 'IR'] },
  aadhaar: { label: 'Aadhaar numbers', icon: '🆔', regions: ['IN'] },
  pan: { label: 'PAN (India tax ID)', icon: '🧾', regions: ['IN'] },
  email: { label: 'Emails', icon: '✉️', regions: [] },
  phone: { label: 'Phone numbers', icon: '📞', regions: [] },
  address: { label: 'Home addresses', icon: '🏠', regions: [] },
  account: { label: 'Account numbers', icon: '🏦', regions: [] },
  dob: { label: 'Dates of birth', icon: '🎂', regions: [] },
  secret: { label: 'API keys & tokens', icon: '🔑', regions: [] },
  face: { label: 'Faces', icon: '🙂', regions: [] },
  barcode: { label: 'Barcodes & QR', icon: '▦', regions: [] },
};

export const TEXT_TYPES = [
  'card',
  'ssn',
  'aadhaar',
  'pan',
  'email',
  'phone',
  'address',
  'account',
  'dob',
  'secret',
];

/** Resolve a language entry (id or pack object) into a validated pack. */
function resolveLanguage(entry, i) {
  if (typeof entry === 'string') {
    const pack = LANGUAGE_PACKS[entry];
    if (!pack)
      throw new TypeError(`createDetector: unknown language "${entry}"`);
    return validateLanguagePack(pack, `languages[${i}]`);
  }
  return validateLanguagePack(entry, `languages[${i}]`);
}

/** Resolve a region id into a shipped region pack. */
function resolveRegion(entry, i) {
  if (typeof entry !== 'string') {
    throw new TypeError(
      `createDetector: regions[${i}] must be a shipped region id`,
    );
  }
  const pack = REGION_PACKS[entry];
  if (!pack) throw new TypeError(`createDetector: unknown region "${entry}"`);
  return pack;
}

/** Merge overlapping hits, preferring the higher-confidence / more specific one. */
function dedupe(hits) {
  hits.sort((a, b) => a.start - b.start || b.end - a.end);
  const res = [];
  for (const h of hits) {
    const last = res[res.length - 1];
    if (last && h.start < last.end) {
      if (h.type === last.type) {
        last.end = Math.max(last.end, h.end);
        last.confidence = Math.max(last.confidence, h.confidence);
      } else if (
        h.confidence > last.confidence &&
        h.end - h.start >= (last.end - last.start) * 0.6
      ) {
        res[res.length - 1] = h;
      }
      continue;
    }
    res.push({ ...h });
  }
  return res;
}

/** Run compiled rules on (digit-mapped) text for the enabled categories. */
function runRules(text, rules, enabled) {
  const on = new Set(enabled);
  const out = [];
  for (const rule of rules) {
    if (!on.has(rule.type)) continue;
    rule.re.lastIndex = 0;
    let m;
    while ((m = rule.re.exec(text)) !== null) {
      if (m[0].length === 0) {
        rule.re.lastIndex++;
        continue;
      }
      const conf = rule.validate ? rule.validate(m[0]) : rule.confidence;
      if (!conf) continue;
      let start = m.index;
      let end = m.index + m[0].length;
      if (rule.group) {
        const g = m[rule.group];
        if (!g) continue;
        start = m.index + m[0].lastIndexOf(g);
        end = start + g.length;
      }
      while (
        end > start &&
        /[\s.,;:)]/.test(text[end - 1]) &&
        !(text[end - 1] === ')' && text.slice(start, end).includes('('))
      )
        end--;
      while (start < end && /\s/.test(text[start])) start++;
      if (end > start)
        out.push({ type: rule.type, start, end, confidence: conf });
    }
  }
  return dedupe(out);
}

/**
 * Compile one detector for a scope. Unknown ids throw. Pack objects are allowed for languages.
 * @param {{ regions?: string[], languages?: (string|object)[] }} [scope]
 */
export function createDetector(scope) {
  const input = normalizeScopeInput(scope);
  if (!Array.isArray(input.regions) || !Array.isArray(input.languages)) {
    throw new TypeError('createDetector: regions and languages must be arrays');
  }
  const regions = input.regions.map(resolveRegion);
  const languages = input.languages.map(resolveLanguage);
  const ids = {
    regions: regions.map((r) => r.id),
    languages: languages.map((l) => l.id),
  };

  const rules = compileRules(languages, regions);
  const digitMap = mergeDigitMaps(languages);
  const coveredScripts = languages.flatMap((l) => l.scripts);
  const ocrLanguages = languages.flatMap((l) => l.ocr).join('+') || 'eng';
  const textTypes = TEXT_TYPES.filter((id) => {
    const cat = CATEGORIES[id];
    if (!cat.regions.length) return true;
    return cat.regions.some((r) => ids.regions.includes(r));
  });

  /** Find sensitive spans; offsets are into the original text. */
  function findSensitive(text, enabled = textTypes) {
    const value = String(text ?? '');
    if (!value) return [];
    const mapped = applyDigitMap(value, digitMap);
    return runRules(mapped, rules, enabled);
  }

  /** Redact plain text with bullets of the same length. */
  function redactPlainText(text, types = textTypes) {
    const value = String(text ?? '');
    if (!value) return '';
    const hits = findSensitive(value, types);
    if (!hits.length) return value;
    let out = '';
    let i = 0;
    for (const h of hits) {
      out += value.slice(i, h.start);
      out += '•'.repeat(h.end - h.start);
      i = h.end;
    }
    return out + value.slice(i);
  }

  /** Redact and return counts per category, plus scope and coverage warnings. */
  function redactDocument(text, types = textTypes) {
    const value = String(text ?? '');
    const hits = value ? findSensitive(value, types) : [];
    const counts = {};
    for (const hit of hits) counts[hit.type] = (counts[hit.type] || 0) + 1;
    // Match the public findings field order (type, label, count).
    return {
      text: redactPlainText(value, types),
      findings: Object.entries(counts).map(([type, count]) => ({
        type,
        label: CATEGORIES[type]?.label || type,
        count,
      })),
      scope: { regions: [...ids.regions], languages: [...ids.languages] },
      warnings: scriptWarnings(value, coveredScripts),
    };
  }

  return {
    findSensitive,
    redactDocument,
    redactPlainText,
    textTypes,
    ocrLanguages,
    scope: { regions: [...ids.regions], languages: [...ids.languages] },
    coveredScripts,
    labelStarters: languages.flatMap((l) =>
      Object.values(l.labels || {}).flat(),
    ),
    digitMap,
  };
}

/** Detector used by the top-level functions when no scope is chosen. */
export const defaultDetector = createDetector(DEFAULT_SCOPE);
