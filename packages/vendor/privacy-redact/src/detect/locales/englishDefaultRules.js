/**
 * Today's English-default rule list, kept intact so existing tests stay green.
 * createDetector uses this when 'en' is in scope; other language packs append.
 */
import {
  luhn,
  verhoeff,
  looksLikePan,
  PAN_DIGIT_TO_LETTER,
  PAN_HOLDER_TYPES,
} from './checksums.js';

const STATES =
  'AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY';
const PROVINCES = 'AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT';
const STREET_SUFFIX_BASE =
  'Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Court|Ct|Way|Place|Pl|Terrace|Ter|Parkway|Pkwy|Circle|Cir|Highway|Hwy|Trail|Trl|Square|Sq|Loop|Alley|Row';
const STREET_SUFFIX = `${STREET_SUFFIX_BASE}|${STREET_SUFFIX_BASE.toUpperCase()}`;
const DATE = String.raw`(?:\d{1,2}[\/.\-]\d{1,2}[\/.\-](?:\d{4}|\d{2})|\d{4}[\/.\-]\d{1,2}[\/.\-]\d{1,2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?,?\s+\d{4})`;

/** Full rule list matching pre-locale English detection. */
export const ENGLISH_DEFAULT_RULES = [
  {
    type: 'email',
    re: /[A-Za-z0-9._%+\-]+[@＠¢©®¤][A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}/g,
    confidence: 0.98,
  },
  {
    type: 'card',
    re: /(?<![\d])(?:\d[ \-]?){12,18}\d(?![\d])/g,
    validate(m) {
      const digits = m.replace(/\D/g, '');
      if (digits.length < 13 || digits.length > 19) return 0;
      if (luhn(digits)) return 0.97;
      if (/^\d{4}[ \-]\d{4}[ \-]\d{4}[ \-]\d{4}$/.test(m.trim())) return 0.75;
      if (/^\d{4}[ \-]\d{6}[ \-]\d{5}$/.test(m.trim())) return 0.75;
      return 0;
    },
  },
  {
    type: 'card',
    re: /(?:[*xX•●·]{4}[ \-]?){1,3}\d{4}\b/g,
    confidence: 0.8,
  },
  {
    type: 'ssn',
    re: /(?<![\d\-])(?!000|666|9\d\d)\d{3}[\- ](?!00)\d{2}[\- ](?!0000)\d{4}(?![\d\-])/g,
    confidence: 0.95,
  },
  {
    type: 'ssn',
    re: /\b(?:SSN|SS#|Social\s+Security(?:\s+(?:No|Number|#))?\.?|SIN|Tax\s*ID|TIN|EIN)\s*[:#\-]?\s*([\dXx*\- ]{9,12})\b/gi,
    group: 1,
    confidence: 0.9,
  },
  {
    type: 'aadhaar',
    re: /(?<![\d\-])(?<!\d[ \-])[2-9]\d{3}([ \-]?)\d{4}\1\d{4}(?!\d|[ \-]\d|-)/g,
    validate: (m) => (verhoeff(m.replace(/\D/g, '')) ? 0.95 : 0),
  },
  {
    type: 'aadhaar',
    re: /\b(?:aa?dha{1,2}r|UID(?:AI)?)(?:\s+(?:Card|No|Number|Num|ID))*\.?\s*[:#\-\u2013\u2014]?\s*(\d{4}[ \-]?\d{4}[ \-]?\d{4})(?!\d)/gi,
    group: 1,
    confidence: 0.9,
  },
  {
    type: 'pan',
    re: /\b[A-Z0-9]{10}\b/g,
    validate(m) {
      if (!looksLikePan(m, 8)) return 0;
      const fourth = /[A-Z]/.test(m[3]) ? m[3] : PAN_DIGIT_TO_LETTER[m[3]];
      return PAN_HOLDER_TYPES.includes(fourth) ? 0.95 : 0;
    },
  },
  {
    type: 'pan',
    re: /\b(?:Permanent\s+Account\s+(?:No|Number)|PAN)(?:\s*\(\s*PAN\s*\))?(?:\s+(?:No|Number|Card))?\.?\s*[:;,#=\-\u2013\u2014]?\s*([A-Z0-9]{5} ?[A-Z0-9]{4} ?[A-Z0-9|\])!\/\\])(?![A-Za-z0-9])/gi,
    group: 1,
    validate: (m) =>
      looksLikePan(m.replace(/\s/g, '').toUpperCase().slice(-10)) ? 0.9 : 0,
  },
  {
    type: 'phone',
    re: /(?<![\w@.\-\/])(?:\+?1[\s.\-]?)?(?:\(\d{3}\)\s?|\d{3}[\s.\-])\d{3}[\s.\-]\d{4}(?![\d\-])/g,
    confidence: 0.9,
  },
  {
    type: 'phone',
    re: /(?<![\w@.\-\/])\+\d{1,3}[\s.\-]?(?:\(?\d{1,4}\)?[\s.\-]?){2,5}\d{2,4}(?![\d\-])/g,
    validate(m) {
      const n = m.replace(/\D/g, '').length;
      return n >= 8 && n <= 15 ? 0.85 : 0;
    },
  },
  {
    type: 'phone',
    re: /\b(?:Mobile|Mob|Phone|Ph|Phn|Tel|Telephone|Cell|Whatsapp|WA|Contact)\s*(?:No|Number|#)?\.?\s*[:#\-]?\s*(\+?\d[\d\s.\-()]{7,16}\d)/gi,
    group: 1,
    validate(m) {
      const n = m.replace(/\D/g, '').length;
      return n >= 10 && n <= 15 ? 0.92 : 0;
    },
  },
  {
    type: 'phone',
    re: /(?<![\w@/])(?:\+91[\s.\-]?)?[6-9]\d{4}[\s.\-]\d{5}(?!\d)/g,
    confidence: 0.88,
  },
  {
    type: 'phone',
    re: /(?<![\w@/.\-])[6-9]\d{9}(?![\d\-@/]|\.\d)/g,
    confidence: 0.75,
  },
  {
    type: 'address',
    re: new RegExp(
      String.raw`\b\d{1,6}[A-Za-z]?\s+(?:(?:N|S|E|W|NE|NW|SE|SW|North|South|East|West|NORTH|SOUTH|EAST|WEST)\.?\s+)?(?:[A-Z0-9][A-Za-z0-9.'\-]*\s+){0,3}?(?:${STREET_SUFFIX})\b\.?(?:\s+(?:NW|NE|SW|SE|N|S|E|W)\b\.?)?(?:,?\s*(?:Apt|Apartment|Suite|Ste|Unit|Fl|Floor|APT|SUITE|STE|UNIT|#)\.?\s*[\w\-]+)?`,
      'g',
    ),
    validate: (m) => (/^\d/.test(m) ? 0.85 : 0),
  },
  {
    type: 'address',
    re: new RegExp(
      String.raw`\b[A-Z][A-Za-z.'\-]+(?:\s[A-Z][A-Za-z.'\-]+){0,3},?\s+(?:${STATES})\.?\s+\d{5}(?:-\d{4})?\b`,
      'g',
    ),
    confidence: 0.9,
  },
  {
    type: 'address',
    re: new RegExp(
      String.raw`\b[A-Z][A-Za-z.'\-]+(?:\s[A-Z][A-Za-z.'\-]+){0,3},?\s+(?:${PROVINCES})\s+[A-Z]\d[A-Z][ \-]?\d[A-Z]\d\b`,
      'g',
    ),
    confidence: 0.9,
  },
  {
    type: 'address',
    re: /\bP\.?\s?O\.?\s+Box\s+\d+\b/gi,
    confidence: 0.9,
  },
  {
    type: 'address',
    re: /\b[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}\b/g,
    confidence: 0.6,
  },
  {
    type: 'account',
    re: /\b(?:Acct|Account|Routing|ABA|Member|Policy|Patient|MRN|Claim|Customer|License|Licence|Passport|Employee|Driver'?s?\s+Lic(?:ense)?)\.?\s*(?:ID|No|Number|Num|#)?\.?\s*[:#\-]?\s*((?=[A-Z\-]*\d)[A-Z0-9][A-Z0-9\-]{5,})/gi,
    group: 1,
    confidence: 0.85,
  },
  {
    type: 'account',
    re: /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}(?:[ ]?[A-Z0-9]{1,4})?\b/g,
    validate: (m) =>
      m.replace(/\s/g, '').length >= 15 && /\d/.test(m) ? 0.8 : 0,
  },
  {
    type: 'dob',
    re: new RegExp(
      String.raw`\b(?:DOB|D\.O\.B\.?|Date\s+of\s+Birth|Birth\s*date|Birthday|Born)\s*[:\-]?\s*(${DATE})`,
      'gi',
    ),
    group: 1,
    confidence: 0.92,
  },
  {
    type: 'secret',
    re: /\b(?:sk-[A-Za-z0-9_\-]{20,}|sk_(?:live|test)_[A-Za-z0-9]{16,}|pk_(?:live|test)_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[baprs]-[A-Za-z0-9\-]{10,}|AIza[0-9A-Za-z_\-]{30,}|eyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,})\b/g,
    confidence: 0.97,
  },
  {
    type: 'secret',
    re: /\b(?:sk|pk|rk)[_\- ](?:live|test)[_\- ][A-Za-z0-9]{16,}/g,
    confidence: 0.9,
  },
  {
    type: 'secret',
    re: /\b(?:password|passwd|pwd|passcode|secret|token|api[_\- ]?key)\s*[:=]\s*(\S{4,})/gi,
    group: 1,
    confidence: 0.85,
  },
];
