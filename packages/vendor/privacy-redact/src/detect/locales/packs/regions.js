/**
 * Region packs: country formats. Not a public host format in this version.
 * Value shapes feed the labelled-rule compiler; unlabelledRules keep today's regexes.
 */
import {
  verhoeff,
  looksLikePan,
  PAN_DIGIT_TO_LETTER,
  PAN_HOLDER_TYPES,
} from '../checksums.js';

const STATES =
  'AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY';
const PROVINCES = 'AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT';
const STREET_SUFFIX_BASE =
  'Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Court|Ct|Way|Place|Pl|Terrace|Ter|Parkway|Pkwy|Circle|Cir|Highway|Hwy|Trail|Trl|Square|Sq|Loop|Alley|Row';
const STREET_SUFFIX = `${STREET_SUFFIX_BASE}|${STREET_SUFFIX_BASE.toUpperCase()}`;

/** Shared street-line rule for US, CA, and GB. */
const STREET_LINE = {
  type: 'address',
  re: new RegExp(
    String.raw`\b\d{1,6}[A-Za-z]?\s+(?:(?:N|S|E|W|NE|NW|SE|SW|North|South|East|West|NORTH|SOUTH|EAST|WEST)\.?\s+)?(?:[A-Z0-9][A-Za-z0-9.'\-]*\s+){0,3}?(?:${STREET_SUFFIX})\b\.?(?:\s+(?:NW|NE|SW|SE|N|S|E|W)\b\.?)?(?:,?\s*(?:Apt|Apartment|Suite|Ste|Unit|Fl|Floor|APT|SUITE|STE|UNIT|#)\.?\s*[\w\-]+)?`,
    'g',
  ),
  validate: (m) => (/^\d/.test(m) ? 0.85 : 0),
  regions: ['US', 'CA', 'GB'],
};

/** Iranian national ID (کد ملی): 10 digits with a mod-11 check digit. */
function irNationalId(value) {
  const digits = value.replace(/\D/g, '');
  if (digits.length !== 10 || /^(\d)\1{9}$/.test(digits)) return false;
  const sum = [...digits.slice(0, 9)].reduce(
    (total, digit, index) => total + Number(digit) * (10 - index),
    0,
  );
  const remainder = sum % 11;
  const expected = remainder < 2 ? remainder : 11 - remainder;
  return Number(digits[9]) === expected;
}

/** Iranian IBAN (شبا): IR + 24 digits, mod-97. */
function irSheba(value) {
  const sheba = value.replace(/\s/g, '').toUpperCase();
  if (!/^IR\d{24}$/.test(sheba)) return false;
  const moved = `${sheba.slice(4)}${sheba.slice(0, 4)}`.replace('IR', '1827');
  let remainder = 0;
  for (const char of moved) remainder = (remainder * 10 + Number(char)) % 97;
  return remainder === 1;
}

export const REGION_PACKS = {
  US: {
    id: 'US',
    categories: ['ssn', 'phone', 'address', 'account'],
    valueShapes: {
      ssn: {
        source: String.raw`([\dXx*\- ]{9,12})`,
        group: 1,
        confidence: 0.9,
      },
      phone: {
        source: String.raw`(\+?\d[\d\s.\-()]{7,16}\d)`,
        group: 1,
        confidence: 0.92,
        validate: (m) => {
          const n = m.replace(/\D/g, '').length;
          return n >= 10 && n <= 15 ? 0.92 : 0;
        },
      },
    },
    postal: { source: String.raw`\d{5}(?:-\d{4})?`, confidence: 0.9 },
    places: STATES.split('|'),
    unlabelledRules: [
      {
        type: 'ssn',
        re: /(?<![\d\-])(?!000|666|9\d\d)\d{3}[\- ](?!00)\d{2}[\- ](?!0000)\d{4}(?![\d\-])/g,
        confidence: 0.95,
      },
      STREET_LINE,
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
        re: /\bP\.?\s?O\.?\s+Box\s+\d+\b/gi,
        confidence: 0.9,
      },
      {
        type: 'phone',
        re: /(?<![\w@.\-\/])(?:\+?1[\s.\-]?)?(?:\(\d{3}\)\s?|\d{3}[\s.\-])\d{3}[\s.\-]\d{4}(?![\d\-])/g,
        confidence: 0.9,
      },
    ],
  },

  CA: {
    id: 'CA',
    categories: ['ssn', 'address'],
    valueShapes: {
      ssn: {
        source: String.raw`([\dXx*\- ]{9,12})`,
        group: 1,
        confidence: 0.9,
      },
    },
    postal: {
      source: String.raw`[A-Z]\d[A-Z][ \-]?\d[A-Z]\d`,
      confidence: 0.9,
    },
    places: PROVINCES.split('|'),
    unlabelledRules: [
      STREET_LINE,
      {
        type: 'address',
        re: new RegExp(
          String.raw`\b[A-Z][A-Za-z.'\-]+(?:\s[A-Z][A-Za-z.'\-]+){0,3},?\s+(?:${PROVINCES})\s+[A-Z]\d[A-Z][ \-]?\d[A-Z]\d\b`,
          'g',
        ),
        confidence: 0.9,
      },
    ],
  },

  GB: {
    id: 'GB',
    categories: ['address'],
    valueShapes: {},
    postal: {
      source: String.raw`[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}`,
      confidence: 0.6,
    },
    places: [],
    unlabelledRules: [
      STREET_LINE,
      {
        type: 'address',
        re: /\b[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}\b/g,
        confidence: 0.6,
      },
    ],
  },

  IN: {
    id: 'IN',
    categories: ['aadhaar', 'pan', 'phone', 'address'],
    valueShapes: {
      aadhaar: {
        source: String.raw`(\d{4}[ \-]?\d{4}[ \-]?\d{4})(?!\d)`,
        group: 1,
        confidence: 0.9,
      },
      pan: {
        source: String.raw`([A-Z0-9]{5} ?[A-Z0-9]{4} ?[A-Z0-9|\])!\/\\])(?![A-Za-z0-9])`,
        group: 1,
        confidence: 0.9,
        validate: (m) =>
          looksLikePan(m.replace(/\s/g, '').toUpperCase().slice(-10)) ? 0.9 : 0,
      },
      phone: {
        source: String.raw`(\+?\d[\d\s.\-()]{7,16}\d)`,
        group: 1,
        confidence: 0.92,
        validate: (m) => {
          const n = m.replace(/\D/g, '').length;
          return n >= 10 && n <= 15 ? 0.92 : 0;
        },
      },
    },
    /** Six digits starting 1-9; never a bare number without a label or place. */
    postal: { source: String.raw`[1-9]\d{5}`, confidence: 0.9 },
    places: [
      'Andaman and Nicobar',
      'Andhra Pradesh',
      'Arunachal Pradesh',
      'Assam',
      'Bihar',
      'Chandigarh',
      'Chhattisgarh',
      'Dadra and Nagar Haveli',
      'Daman and Diu',
      'Delhi',
      'Goa',
      'Gujarat',
      'Haryana',
      'Himachal Pradesh',
      'Jammu and Kashmir',
      'Jharkhand',
      'Karnataka',
      'Kerala',
      'Ladakh',
      'Lakshadweep',
      'Madhya Pradesh',
      'Maharashtra',
      'Manipur',
      'Meghalaya',
      'Mizoram',
      'Nagaland',
      'Odisha',
      'Puducherry',
      'Punjab',
      'Rajasthan',
      'Sikkim',
      'Tamil Nadu',
      'Telangana',
      'Tripura',
      'Uttar Pradesh',
      'Uttarakhand',
      'West Bengal',
    ],
    unlabelledRules: [
      {
        type: 'aadhaar',
        re: /(?<![\d\-])(?<!\d[ \-])[2-9]\d{3}([ \-]?)\d{4}\1\d{4}(?!\d|[ \-]\d|-)/g,
        validate: (m) => (verhoeff(m.replace(/\D/g, '')) ? 0.95 : 0),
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
        type: 'phone',
        re: /(?<![\w@/])(?:\+91[\s.\-]?)?[6-9]\d{4}[\s.\-]\d{5}(?!\d)/g,
        confidence: 0.88,
      },
      {
        type: 'phone',
        re: /(?<![\w@/.\-])[6-9]\d{9}(?![\d\-@/]|\.\d)/g,
        confidence: 0.75,
      },
      // Landline: 0 + area + subscriber, 10 or 11 digits total.
      {
        type: 'phone',
        re: /(?<![\d])0\d{2,4}[\s.\-]?\d{6,8}(?!\d)/g,
        validate(m) {
          const n = m.replace(/\D/g, '').length;
          return n === 10 || n === 11 ? 0.85 : 0;
        },
      },
      // Masked Aadhaar: XXXX XXXX 1234 (beats masked-card at 0.8).
      {
        type: 'aadhaar',
        re: /(?:[*xX•●·]{4}[ \-]?){2}\d{4}(?!\d)/g,
        confidence: 0.85,
      },
    ],
  },

  IR: {
    id: 'IR',
    categories: ['ssn', 'phone', 'account'],
    valueShapes: {
      ssn: {
        source: String.raw`(\d{10})`,
        group: 1,
        confidence: 0.9,
        validate: (m) => (irNationalId(m) ? 0.9 : 0),
      },
      phone: {
        source: String.raw`(\+?98[\d\s\-()]{9,14}|0?9[\d\s\-]{9,12})`,
        group: 1,
        confidence: 0.9,
      },
      account: {
        source: String.raw`(IR[\d\s]{24,30})`,
        group: 1,
        confidence: 0.95,
        validate: (m) => (irSheba(m) ? 0.95 : 0),
      },
    },
    postal: { source: String.raw`\d{10}`, confidence: 0.6 },
    places: [],
    unlabelledRules: [
      {
        type: 'account',
        re: /\bIR\s?\d{2}(?:\s?\d{4}){5}\s?\d{2}\b/gi,
        validate: (m) => (irSheba(m) ? 0.95 : 0),
      },
      {
        type: 'ssn',
        re: /(?<!\d)\d{10}(?!\d)/g,
        validate: (m) => (irNationalId(m) ? 0.85 : 0),
      },
      {
        type: 'phone',
        re: /(?<!\d)(?:\+?98|0098|0)?9\d{9}(?!\d)/g,
        confidence: 0.85,
      },
    ],
  },
};
