import {
  CorpusEntry,
  CorpusFormat,
  CorpusLanguage,
  LabeledEntity,
} from './types';

/** Deterministic PRNG (mulberry32) so the corpus is reproducible. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

class EntryBuilder {
  private text = '';
  private readonly entities: LabeledEntity[] = [];

  add(literal: string): this {
    this.text += literal;
    return this;
  }

  entity(entityType: string, value: string): this {
    const start = this.text.length;
    this.text += value;
    this.entities.push({ entityType, start, end: this.text.length });
    return this;
  }

  build(
    id: string,
    language: CorpusLanguage,
    format: CorpusFormat,
  ): CorpusEntry {
    return {
      id,
      language,
      format,
      text: this.text,
      entities: [...this.entities],
    };
  }
}

const FIRST_EN = [
  'Rahul',
  'Ananya',
  'Vikram',
  'Priya',
  'Rohan',
  'Meera',
  'Arjun',
  'Sofia',
  'James',
  'Amina',
];
const LAST_EN = [
  'Sharma',
  'Rao',
  'Mehta',
  'Nair',
  'Kapoor',
  'Iyer',
  'Desai',
  'Patel',
  'Khan',
  'Smith',
];
const FIRST_FA = ['سارا', 'علی', 'مریم', 'نیما', 'زهرا', 'رضا', 'آرزو', 'کاوه'];
const LAST_FA = ['احمدی', 'رضایی', 'کریمی', 'محمدی', 'حسینی', 'موسوی'];
const FIRST_AR = ['أحمد', 'فاطمة', 'علي', 'مريم', 'خالد', 'سلمى'];
const LAST_AR = ['المصري', 'السعودي', 'العراقي', 'اللبناني'];
const CITIES_EN = ['Mumbai', 'Bengaluru', 'Pune', 'Delhi', 'Chennai'];
const CITIES_FA = ['تهران', 'اصفهان', 'مشهد', 'شیراز'];
const CITIES_AR = ['دبي', 'القاهرة', 'الرياض', 'بيروت'];

function pick<T>(values: T[], random: () => number): T {
  return values[Math.floor(random() * values.length) % values.length];
}

function digits(random: () => number, count: number): string {
  let output = '';
  for (let index = 0; index < count; index++) {
    output += Math.floor(random() * 10);
  }
  return output;
}

function email(random: () => number): string {
  const domain = pick(['example.com', 'example.org', 'example.net'], random);
  return `user.${digits(random, 4)}@${domain}`;
}

function phoneIn(random: () => number): string {
  return `+91 98${digits(random, 3)} ${digits(random, 5)}`;
}

function phoneFa(random: () => number): string {
  return `0912${digits(random, 7)}`;
}

function phoneAr(random: () => number): string {
  return `+971 5${digits(random, 8)}`;
}

/** Luhn-valid 16-digit card, grouped 4-4-4-4. */
function creditCard(random: () => number): string {
  let body = '4111';
  while (body.length < 15) body += Math.floor(random() * 10);
  let sum = 0;
  for (let index = 0; index < body.length; index++) {
    let digit = Number(body[body.length - 1 - index]);
    if (index % 2 === 0) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  const full = `${body}${(10 - (sum % 10)) % 10}`;
  return full.replace(/(\d{4})(?=\d)/g, '$1 ');
}

/** 10-digit Iranian national ID with a valid mod-11 check digit. */
function iranNationalId(random: () => number): string {
  let firstNine = digits(random, 9);
  if (/^(\d)\1{8}$/.test(firstNine)) firstNine = '123456789';
  const sum = [...firstNine].reduce(
    (total, digit, index) => total + Number(digit) * (10 - index),
    0,
  );
  const remainder = sum % 11;
  const check = remainder < 2 ? remainder : 11 - remainder;
  return `${firstNine}${check}`;
}

/** IR IBAN with a valid mod-97 check, grouped in fours. */
function iranSheba(random: () => number): string {
  const bban = digits(random, 22);
  let remainder = 0;
  for (const char of `${bban}1827`) {
    remainder = (remainder * 10 + Number(char)) % 97;
  }
  const check = (1 - ((remainder * 100) % 97) + 97) % 97;
  const iban = `IR${String(check).padStart(2, '0')}${bban}`;
  return iban.replace(/(.{4})(?=.)/g, '$1 ');
}

function ipAddress(random: () => number): string {
  return [
    '10',
    1 + Math.floor(random() * 254),
    1 + Math.floor(random() * 254),
    1 + Math.floor(random() * 254),
  ].join('.');
}

/**
 * Synthetic, hand-labelled evaluation corpus.
 *
 * Values are generated (never real people's data) and every span is recorded
 * by the builder at insertion time, so labels are independent of the detector.
 */
export function buildCorpus(): CorpusEntry[] {
  const random = seededRandom(42);
  const entries: CorpusEntry[] = [];
  let sequence = 0;
  const id = (language: string, format: string) =>
    `${language}-${format}-${sequence++}`;

  // English prose with structured identifiers.
  for (let index = 0; index < 8; index++) {
    const person = `${pick(FIRST_EN, random)} ${pick(LAST_EN, random)}`;
    entries.push(
      new EntryBuilder()
        .add('Contact ')
        .entity('PERSON', person)
        .add(' at ')
        .entity('EMAIL_ADDRESS', email(random))
        .add(' or ')
        .entity('PHONE_NUMBER', phoneIn(random))
        .add('. Card ')
        .entity('CREDIT_CARD', creditCard(random))
        .add(' was used from ')
        .entity('IP_ADDRESS', ipAddress(random))
        .add('.')
        .build(id('en', 'text'), 'en', 'text'),
    );
  }

  for (let index = 0; index < 4; index++) {
    entries.push(
      new EntryBuilder()
        .add('Address: Flat ')
        .add(`${101 + index}, Sunrise Apartments, Andheri West, `)
        .entity('LOCATION', pick(CITIES_EN, random))
        .add(' ')
        .entity('IN_PIN_CODE', '400053')
        .add('.')
        .build(id('en', 'address'), 'en', 'text'),
    );
  }

  for (let index = 0; index < 3; index++) {
    entries.push(
      new EntryBuilder()
        .add('Aadhaar ')
        .entity('IN_AADHAAR', '2345 6789 0123')
        .add(' and PAN ')
        .entity('IN_PAN', `ABCDE${digits(random, 4)}F`)
        .add(' verified.')
        .build(id('en', 'india'), 'en', 'text'),
    );
  }

  // Persian prose.
  for (let index = 0; index < 8; index++) {
    const person = `${pick(FIRST_FA, random)} ${pick(LAST_FA, random)}`;
    entries.push(
      new EntryBuilder()
        .add('کاربر ')
        .entity('PERSON', person)
        .add(' با ایمیل ')
        .entity('EMAIL_ADDRESS', email(random))
        .add(' و شماره ')
        .entity('PHONE_NUMBER', phoneFa(random))
        .add(' در ')
        .entity('LOCATION', pick(CITIES_FA, random))
        .add(' کد ملی ')
        .entity('IR_NATIONAL_ID', iranNationalId(random))
        .add(' شبا ')
        .entity('IR_SHEBA', iranSheba(random))
        .add(' ثبت شد.')
        .build(id('fa', 'text'), 'fa', 'text'),
    );
  }

  for (let index = 0; index < 3; index++) {
    entries.push(
      new EntryBuilder()
        .add('نشانی: ')
        .entity('LOCATION', pick(CITIES_FA, random))
        .add('، کد پستی ')
        .entity('IR_POSTAL_CODE', digits(random, 10))
        .add('.')
        .build(id('fa', 'postal'), 'fa', 'text'),
    );
  }

  // Arabic prose.
  for (let index = 0; index < 5; index++) {
    entries.push(
      new EntryBuilder()
        .add('المستخدم ')
        .entity('PERSON', `${pick(FIRST_AR, random)} ${pick(LAST_AR, random)}`)
        .add(' في ')
        .entity('LOCATION', pick(CITIES_AR, random))
        .add('، الهاتف ')
        .entity('PHONE_NUMBER', phoneAr(random))
        .add(' والبريد ')
        .entity('EMAIL_ADDRESS', email(random))
        .add('.')
        .build(id('ar', 'text'), 'ar', 'text'),
    );
  }

  // Mixed English / Persian / Arabic.
  for (let index = 0; index < 5; index++) {
    entries.push(
      new EntryBuilder()
        .add('Ticket for ')
        .entity('PERSON', `${pick(FIRST_EN, random)} ${pick(LAST_EN, random)}`)
        .add(' / ')
        .entity('PERSON', `${pick(FIRST_FA, random)} ${pick(LAST_FA, random)}`)
        .add(' - email ')
        .entity('EMAIL_ADDRESS', email(random))
        .add(' - هاتف ')
        .entity('PHONE_NUMBER', phoneAr(random))
        .add('.')
        .build(id('mixed', 'text'), 'mixed', 'text'),
    );
  }

  // Structured JSON payloads.
  for (let index = 0; index < 5; index++) {
    entries.push(
      new EntryBuilder()
        .add('{"customer":{"email":"')
        .entity('EMAIL_ADDRESS', email(random))
        .add('","phone":"')
        .entity('PHONE_NUMBER', phoneIn(random))
        .add('","national_id":"')
        .entity('IR_NATIONAL_ID', iranNationalId(random))
        .add('"},"ip":"')
        .entity('IP_ADDRESS', ipAddress(random))
        .add('"}')
        .build(id('en', 'json'), 'en', 'json'),
    );
  }

  // OCR-like layout: line breaks and padding around values.
  for (let index = 0; index < 4; index++) {
    entries.push(
      new EntryBuilder()
        .add('Customer : ')
        .entity('PERSON', `${pick(FIRST_EN, random)} ${pick(LAST_EN, random)}`)
        .add('\nEmail :\n   ')
        .entity('EMAIL_ADDRESS', email(random))
        .add('\nPhone  : ')
        .entity('PHONE_NUMBER', phoneIn(random))
        .add('\n')
        .build(id('en', 'ocr'), 'en', 'ocr'),
    );
  }

  // Malformed / non-PII inputs: precision traps.
  const malformed = [
    '... --- ... ### ???',
    'user@',
    '1234567890123456789012345678901234567890',
    'حروف فارسی بدون داده‌ی شخصی',
    '\uFFFD\uFFFD\uFFFD broken \u0000 payload',
    '{"unterminated": ',
  ];
  for (const text of malformed) {
    entries.push(
      new EntryBuilder()
        .add(text)
        .build(id('none', 'malformed'), 'en', 'malformed'),
    );
  }

  return entries;
}
