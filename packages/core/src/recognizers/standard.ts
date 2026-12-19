import { PatternRecognizer } from './pattern-recognizer';
import { normalizeDigits } from './persian';

/* ------------------------------------------------------------------------- */
/* EMAIL                                                                      */
/* ------------------------------------------------------------------------- */

export const EMAIL_CONTEXT = ['email', 'e-mail', 'mail', 'contact', 'address'];

export function createEmailRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'EmailRecognizer',
    'EMAIL_ADDRESS',
    [
      {
        name: 'email_standard',
        regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/,
        score: 1.0,
      },
    ],
    EMAIL_CONTEXT,
  );
}

/* ------------------------------------------------------------------------- */
/* PHONE (India)                                                              */
/* ------------------------------------------------------------------------- */

const PHONE_CONTEXT = [
  'phone',
  'mobile',
  'contact',
  'tel',
  'telephone',
  'cell',
  'landline',
  'call',
  'whatsapp',
  'sms',
  'reach',
  'dial',
  'number',
  'ph',
];

export function createPhoneRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'InPhoneRecognizer',
    'PHONE_NUMBER',
    [
      // +91 9845012345 / +91-98450-12345 / +919845012345
      {
        name: 'in_phone_mobile_plus91',
        regex: /\+91[\s-]?[6-9]\d[\s-]?\d{4}[\s-]?\d{4}\b/,
        score: 0.7,
      },
      // +91 98450 12345 (5+5 grouping)
      {
        name: 'in_phone_mobile_plus91_5_5',
        regex: /\+91[\s-]?[6-9]\d{4}[\s-]?\d{5}\b/,
        score: 0.7,
      },
      // 098450 12345
      {
        name: 'in_phone_mobile_zero_5_5',
        regex: /\b0[6-9]\d{4}[\s-]?\d{5}\b/,
        score: 0.6,
      },
      // 98450 12345 (bare, 5+5 grouping)
      {
        name: 'in_phone_mobile_bare_5_5',
        regex: /\b[6-9]\d{4}[\s-]\d{5}\b/,
        score: 0.6,
      },
      // 09845012345
      { name: 'in_phone_mobile_zero', regex: /\b0[6-9]\d{9}\b/, score: 0.6 },
      // Bare 10-digit mobile: 9443256789
      { name: 'in_phone_mobile_bare', regex: /\b[6-9]\d{9}\b/, score: 0.6 },
      // US/Canada NANP: (415) 555-2671 / 415-555-2671
      {
        name: 'us_phone_nanp',
        regex: /\b\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/,
        score: 0.5,
      },
      // Landlines with 2/3/4 digit STD codes
      {
        name: 'in_phone_landline_2digit_std',
        regex: /\b0[1-9][0-9][\s-][2-9]\d{7}\b/,
        score: 0.6,
      },
      {
        name: 'in_phone_landline_3digit_std',
        regex: /\b0[1-9][0-9]{2}[\s-][2-9]\d{6}\b/,
        score: 0.6,
      },
      {
        name: 'in_phone_landline_4digit_std',
        regex: /\b0[1-9][0-9]{3}[\s-][2-9]\d{5}\b/,
        score: 0.6,
      },
    ],
    PHONE_CONTEXT,
  );
}

/* ------------------------------------------------------------------------- */
/* CREDIT CARD                                                                */
/* ------------------------------------------------------------------------- */

export function luhnCheck(value: string): boolean {
  const digits = normalizeDigits(value).replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

export function createCreditCardRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'CreditCardRecognizer',
    'CREDIT_CARD',
    [
      {
        name: 'credit_card',
        regex:
          /(?<![0-9۰-۹٠-٩])(?:[0-9۰-۹٠-٩][ -]?){13,18}[0-9۰-۹٠-٩](?![0-9۰-۹٠-٩])/,
        score: 0.5,
        validate: (value) => luhnCheck(value),
      },
    ],
    ['card', 'credit', 'debit', 'visa', 'mastercard', 'amex', 'expiry', 'cvv'],
  );
}

/* ------------------------------------------------------------------------- */
/* IP ADDRESS                                                                 */
/* ------------------------------------------------------------------------- */

export function createIpRecognizer(): PatternRecognizer {
  const ipv4Octet = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
  return new PatternRecognizer(
    'IpAddressRecognizer',
    'IP_ADDRESS',
    [
      {
        name: 'ipv4',
        regex: new RegExp(`\\b(?:${ipv4Octet}\\.){3}${ipv4Octet}\\b`),
        score: 0.6,
      },
      {
        name: 'ipv6',
        regex: /\b(?:[0-9a-fA-F]{1,4}:){2,7}[0-9a-fA-F]{1,4}\b/,
        score: 0.5,
      },
    ],
    ['ip', 'server', 'host', 'address', 'network', 'client'],
  );
}

/* ------------------------------------------------------------------------- */
/* URL                                                                        */
/* ------------------------------------------------------------------------- */

export function createUrlRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'UrlRecognizer',
    'URL',
    [
      {
        name: 'url_http',
        regex: /\bhttps?:\/\/[^\s<>"')]+/i,
        score: 0.6,
      },
      {
        name: 'url_www',
        regex: /\bwww\.[^\s<>"')]+/i,
        score: 0.5,
      },
    ],
    ['url', 'link', 'website', 'visit', 'http'],
  );
}

/* ------------------------------------------------------------------------- */
/* DATE / TIME (natural language dates)                                        */
/* ------------------------------------------------------------------------- */

const MONTHS =
  '(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)';
const ORDINAL_DAY = '(?:[1-9]|[12]\\d|3[01])(?:st|nd|rd|th)';
const PLAIN_DAY = '(?:0?[1-9]|[12]\\d|3[01])';

export function createDateRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'NaturalDateRecognizer',
    'DATE_TIME',
    [
      {
        name: 'ordinal_month_year',
        regex: new RegExp(`\\b${ORDINAL_DAY}\\s+${MONTHS}[\\s,]+\\d{4}\\b`),
        score: 0.85,
      },
      {
        name: 'month_day_year',
        regex: new RegExp(`\\b${MONTHS}\\s+${PLAIN_DAY}[\\s,]+\\d{4}\\b`),
        score: 0.85,
      },
      {
        name: 'day_month_year',
        regex: new RegExp(`\\b${PLAIN_DAY}\\s+${MONTHS}[\\s,]+\\d{4}\\b`),
        score: 0.85,
      },
      {
        name: 'ordinal_month',
        regex: new RegExp(`\\b${ORDINAL_DAY}\\s+${MONTHS}\\b`),
        score: 0.6,
      },
      {
        name: 'month_year',
        regex: new RegExp(`\\b${MONTHS}[\\s,]+\\d{4}\\b`),
        score: 0.5,
      },
      {
        name: 'numeric_date',
        regex: /\b\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}\b/,
        score: 0.6,
      },
      {
        name: 'iso_datetime',
        regex: /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?\b/,
        score: 0.8,
      },
    ],
    [
      'date',
      'dated',
      'on',
      'from',
      'since',
      'until',
      'by',
      'before',
      'after',
      'dob',
      'birth',
    ],
  );
}

/* ------------------------------------------------------------------------- */
/* US identifiers                                                             */
/* ------------------------------------------------------------------------- */

export function createSsnRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'UsSsnRecognizer',
    'US_SSN',
    [
      {
        name: 'us_ssn_dashed',
        regex: /\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/,
        score: 0.6,
      },
      {
        name: 'us_ssn_plain',
        regex: /\b(?!000|666|9\d\d)\d{3}(?!00)\d{2}(?!0000)\d{4}\b/,
        score: 0.2,
      },
    ],
    ['ssn', 'social security', 'tax id', 'tin'],
  );
}

export function createItinRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'UsItinRecognizer',
    'US_ITIN',
    [
      {
        name: 'us_itin',
        regex: /\b9\d{2}-(?:7[0-9]|8[0-8]|9[0-2]|9[4-9])-\d{4}\b/,
        score: 0.6,
      },
    ],
    ['itin', 'tax id', 'taxpayer', 'irs'],
  );
}

export function createEinRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'UsEinRecognizer',
    'US_EIN',
    [{ name: 'us_ein', regex: /\b\d{2}-\d{7}\b/, score: 0.2 }],
    ['ein', 'employer identification', 'tax id', 'irs', 'business'],
  );
}

/* ------------------------------------------------------------------------- */
/* EU identifiers                                                             */
/* ------------------------------------------------------------------------- */

export function createIbanRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'IbanRecognizer',
    'IBAN_CODE',
    [
      {
        name: 'iban',
        regex:
          /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,3})?\b/,
        score: 0.4,
        validate: (value) =>
          /^[A-Z]{2}\d{2}/.test(value) && value.replace(/\s/g, '').length >= 15,
      },
    ],
    ['iban', 'bank', 'account', 'sepa', 'swift', 'bic'],
  );
}

export function createEuVatRecognizer(): PatternRecognizer {
  const country =
    '(?:AT|BE|BG|CY|CZ|DE|DK|EE|ES|FI|FR|GB|GR|HR|HU|IE|IT|LT|LU|LV|MT|NL|PL|PT|RO|SE|SI|SK)';
  return new PatternRecognizer(
    'EuVatRecognizer',
    'EU_VAT',
    [
      {
        name: 'eu_vat',
        regex: new RegExp(`\\b${country}[A-Z0-9]{8,12}\\b`),
        score: 0.3,
      },
    ],
    ['vat', 'tax', 'european union', 'invoice'],
  );
}

export function createUkNinoRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'UkNinoRecognizer',
    'UK_NINO',
    [
      {
        name: 'uk_nino',
        regex: /\b(?!BG|GB|KN|NK|NT|TN|ZZ)[A-CEGHJ-PR-TW-Z]{2}\d{6}[A-D]\b/,
        score: 0.5,
      },
    ],
    ['nino', 'national insurance', 'uk', 'hmrc'],
  );
}

/** All framework-independent standard recognizers. */
export function createStandardRecognizers(): PatternRecognizer[] {
  return [
    createEmailRecognizer(),
    createPhoneRecognizer(),
    createCreditCardRecognizer(),
    createIpRecognizer(),
    createUrlRecognizer(),
    createDateRecognizer(),
    createSsnRecognizer(),
    createItinRecognizer(),
    createEinRecognizer(),
    createIbanRecognizer(),
    createEuVatRecognizer(),
    createUkNinoRecognizer(),
  ];
}
