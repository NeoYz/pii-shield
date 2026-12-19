import { PatternRecognizer } from './pattern-recognizer';

const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const DIGIT = '[0-9۰-۹٠-٩]';

export function normalizeDigits(value: string): string {
  return value.replace(/[۰-۹٠-٩]/g, (char) => {
    const fa = FA_DIGITS.indexOf(char);
    if (fa >= 0) return String(fa);
    const ar = AR_DIGITS.indexOf(char);
    return ar >= 0 ? String(ar) : char;
  });
}

const notDigitBefore = `(?<![0-9۰-۹٠-٩])`;
const notDigitAfter = `(?![0-9۰-۹٠-٩])`;

/** Iranian national ID (کد ملی): 10 digits with a mod-11 check digit. */
export function isValidIranNationalId(value: string): boolean {
  const digits = normalizeDigits(value);
  if (!/^\d{10}$/.test(digits)) return false;
  if (/^(\d)\1{9}$/.test(digits)) return false;
  const sum = [...digits.slice(0, 9)].reduce(
    (total, digit, index) => total + Number(digit) * (10 - index),
    0,
  );
  const remainder = sum % 11;
  const expected = remainder < 2 ? remainder : 11 - remainder;
  return Number(digits[9]) === expected;
}

/** Iranian IBAN (شبا): IR + 24 digits, validated with mod-97. */
export function isValidIranSheba(value: string): boolean {
  const sheba = value.replace(/\s/g, '').toUpperCase();
  if (!/^IR\d{24}$/.test(sheba)) return false;
  const moved = `${sheba.slice(4)}${sheba.slice(0, 4)}`.replace('IR', '1827');
  let remainder = 0;
  for (const char of moved) remainder = (remainder * 10 + Number(char)) % 97;
  return remainder === 1;
}

export function createIranNationalIdRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'IranNationalIdRecognizer',
    'IR_NATIONAL_ID',
    [
      {
        name: 'ir_national_id',
        regex: new RegExp(`${notDigitBefore}${DIGIT}{10}${notDigitAfter}`),
        // A validated mod-11 checksum is stronger evidence than a generic
        // bare 10-digit phone pattern (even context-boosted), so it wins
        // overlap resolution.
        score: 0.9,
        validate: (value) => isValidIranNationalId(value),
      },
    ],
    ['کد ملی', 'کدملی', 'شناسه ملی', 'national id', 'melli'],
  );
}

export function createIranShebaRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'IranShebaRecognizer',
    'IR_SHEBA',
    [
      {
        name: 'ir_sheba',
        regex: new RegExp(`\\bIR[ ]?${DIGIT}(?:[ ]?${DIGIT}){23}`, 'i'),
        score: 0.85,
        validate: (value) => isValidIranSheba(value),
      },
    ],
    ['شبا', 'حساب', 'iban', 'sheba', 'bank'],
  );
}

export function createIranMobileRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'IranMobileRecognizer',
    'PHONE_NUMBER',
    [
      {
        name: 'ir_mobile',
        regex: new RegExp(
          `(?<![0-9۰-۹٠-٩])(?:\\+?98|0098|[0۰٠])?[9۹٩]${DIGIT}{9}${notDigitAfter}`,
        ),
        score: 0.6,
      },
    ],
    ['موبایل', 'همراه', 'تلفن', 'mobile', 'phone', 'tel'],
  );
}

export function createIranPostalCodeRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'IranPostalCodeRecognizer',
    'IR_POSTAL_CODE',
    [
      {
        name: 'ir_postal_code',
        regex: new RegExp(`${notDigitBefore}${DIGIT}{10}${notDigitAfter}`),
        score: 0.2,
      },
    ],
    ['کد پستی', 'پستی', 'postal', 'zip', 'postcode'],
  );
}

/** All Iran-specific recognizers. */
export function createIranRecognizers(): PatternRecognizer[] {
  return [
    createIranNationalIdRecognizer(),
    createIranShebaRecognizer(),
    createIranMobileRecognizer(),
    createIranPostalCodeRecognizer(),
  ];
}
