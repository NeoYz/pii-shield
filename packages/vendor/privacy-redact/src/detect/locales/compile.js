/**
 * Compiles language and region packs into the regex rule list a detector runs.
 */
import { ENGLISH_DEFAULT_RULES } from './englishDefaultRules.js';
import { UNIVERSAL_RULES } from './universal.js';
import { escapeRe, labelForms } from './validate.js';
import { REGION_PACKS } from './packs/regions.js';

const BOUND_START = String.raw`(?<![\p{L}\p{M}\p{N}_])`;
const SEP = String.raw`\.?\s*[:#;\-=\u2013\u2014]?\s*`;

/** Build one alternation from literal labels, including NFC/NFD forms. */
function altFromLabels(labels) {
  const forms = [];
  const seen = new Set();
  for (const label of labels) {
    for (const form of labelForms(label)) {
      const spaced = escapeRe(form)
        .replace(/\\ /g, String.raw`\s+`)
        .replace(/ /g, String.raw`\s+`);
      if (seen.has(spaced)) continue;
      seen.add(spaced);
      forms.push(spaced);
    }
  }
  forms.sort((a, b) => b.length - a.length);
  return forms.join('|');
}

/** Optional suffix group after a label (No, संख्या, …). */
function suffixGroup(suffixes) {
  if (!suffixes?.length) return '';
  const alt = altFromLabels(suffixes);
  return String.raw`(?:\s+(?:${alt}))*`;
}

/**
 * Labelled rules: for each category with a value shape in a scoped region,
 * combine every label for that category from scoped languages.
 */
export function compileLabelledRules(languages, regions) {
  const rules = [];
  const shapesByType = new Map();
  for (const region of regions) {
    for (const [type, shape] of Object.entries(region.valueShapes || {})) {
      if (!shapesByType.has(type)) shapesByType.set(type, shape);
    }
  }

  for (const [type, shape] of shapesByType) {
    const labels = [];
    for (const lang of languages) {
      const list = lang.labels?.[type];
      if (list) labels.push(...list);
    }
    if (!labels.length) continue;

    const labelAlt = altFromLabels(labels);
    const suffixes = languages.flatMap((l) => l.labelSuffixes || []);
    const hasLatin = labels.some((l) => /[A-Za-z]/.test(l));
    const flags = hasLatin ? 'giu' : 'gu';
    const source = `${BOUND_START}(?:${labelAlt})${suffixGroup(suffixes)}${SEP}${shape.source}`;
    rules.push({
      type,
      re: new RegExp(source, flags),
      group: shape.group ?? 1,
      confidence: shape.confidence,
      validate: shape.validate,
    });
  }
  return rules;
}

/** Postal rules: postal labels or place names followed by the region's postal shape. */
export function compilePostalRules(languages, regions) {
  const rules = [];
  for (const region of regions) {
    if (!region.postal?.source) continue;
    const postalLabels = languages.flatMap((l) => l.postalLabels || []);
    const places = [
      ...(region.places || []),
      ...languages.flatMap((l) => l.places?.[region.id] || []),
    ];
    if (postalLabels.length) {
      const alt = altFromLabels(postalLabels);
      const hasLatin = postalLabels.some((l) => /[A-Za-z]/.test(l));
      rules.push({
        type: 'address',
        re: new RegExp(
          `${BOUND_START}(?:${alt})${SEP}(${region.postal.source})`,
          hasLatin ? 'giu' : 'gu',
        ),
        group: 1,
        confidence: region.postal.confidence ?? 0.9,
      });
    }
    if (places.length) {
      const alt = altFromLabels(places);
      const hasLatin = places.some((l) => /[A-Za-z]/.test(l));
      rules.push({
        type: 'address',
        re: new RegExp(
          `${BOUND_START}(?:${alt})${SEP}(${region.postal.source})`,
          hasLatin ? 'giu' : 'gu',
        ),
        group: 1,
        confidence: region.postal.confidence ?? 0.9,
      });
    }
  }
  return rules;
}

/** Extra India unlabelled rules not yet folded into the frozen English list. */
export function indiaExtraRules(regions) {
  if (!regions.some((r) => r.id === 'IN')) return [];
  return [
    {
      type: 'phone',
      re: /(?<![\d])0\d{2,4}[\s.\-]?\d{6,8}(?!\d)/g,
      validate(m) {
        const n = m.replace(/\D/g, '').length;
        return n === 10 || n === 11 ? 0.85 : 0;
      },
    },
    {
      type: 'aadhaar',
      re: /(?:[*xX•●·]{4}[ \-]?){2}\d{4}(?!\d)/g,
      confidence: 0.85,
    },
  ];
}

/** Region rules that are not part of the English defaults (e.g. Iran). */
function extraRegionRules(regions) {
  const ids = new Set(regions.map((region) => region.id));
  return ids.has('IR') ? REGION_PACKS.IR.unlabelledRules : [];
}

/**
 * Build the rule list for one resolved scope.
 * When English is on, reuse the frozen default list so current tests stay unchanged.
 */
export function compileRules(languages, regions) {
  const hasEn = languages.some((l) => l.id === 'en');
  const otherLangs = languages.filter((l) => l.id !== 'en');

  if (hasEn) {
    const rules = [
      ...ENGLISH_DEFAULT_RULES,
      ...indiaExtraRules(regions),
      ...extraRegionRules(regions),
      ...compileLabelledRules(otherLangs, regions),
      ...compilePostalRules(languages, regions),
    ];
    return rules;
  }

  const seen = new Set();
  const unlabelled = [];
  for (const region of regions) {
    for (const rule of region.unlabelledRules || []) {
      const key = `${rule.type}:${rule.re}`;
      if (seen.has(key)) continue;
      seen.add(key);
      unlabelled.push(rule);
    }
  }
  return [
    ...UNIVERSAL_RULES,
    ...unlabelled,
    ...compileLabelledRules(languages, regions),
    ...compilePostalRules(languages, regions),
  ];
}

/** Merge digit tables from every language in scope. */
export function mergeDigitMaps(languages) {
  const map = Object.create(null);
  for (const lang of languages) {
    if (!lang.digits) continue;
    Object.assign(map, lang.digits);
  }
  return map;
}

/** Map native digits to ASCII one code unit at a time so offsets stay stable. */
export function applyDigitMap(text, digitMap) {
  if (!digitMap || !Object.keys(digitMap).length) return text;
  let out = '';
  for (const ch of text) out += digitMap[ch] ?? ch;
  return out;
}
