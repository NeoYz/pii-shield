/**
 * Deterministic generator for the focused multilingual integration corpus.
 *
 * Fixed seed, held-out name/city pools (checked against the repo gazetteers by
 * the evaluator), and exact pre-computed spans. This corpus is for integration
 * evaluation only - it is not training data and must not be used to tune the
 * recognizers it measures.
 *
 *   npx tsx bench/ner-eval/generate.ts
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

type Language = 'en' | 'fa' | 'ar' | 'mixed';

interface GoldEntity {
  type: string;
  value: string;
}

interface Document {
  id: string;
  language: Language;
  text: string;
  entities: Array<GoldEntity & { start: number; end: number }>;
  negative: boolean;
}

// Seeded PRNG (mulberry32) - reproducible corpus.
function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const random = rng(20261219);
const pick = <T>(items: T[]): T => items[Math.floor(random() * items.length)];
const digits = (length: number): string =>
  Array.from({ length }, () => Math.floor(random() * 10)).join('');

const ENGLISH = {
  people: [
    'Zubin Mehta',
    'Ananya Iyer',
    'Tobias Klein',
    'Mina Okafor',
    'Dmitri Volkov',
    'Lucia Moreau',
    'Hiroshi Tanaka',
    'Fatima Al-Nasser',
    'Owen Gallagher',
    'Priya Raman',
    'Mateo Alvarez',
    'Ingrid Solberg',
  ],
  cities: [
    'Kochi',
    'Ljubljana',
    'Valparaiso',
    'Kumasi',
    'Hokkaido',
    'Toulouse',
    'Cartagena',
    'Mombasa',
    'Reykjavik',
    'Bandung',
  ],
  streets: [
    '12 Marigold Lane',
    '48 Harbour Street',
    '7 Kestrel Road',
    '221 Cedar Avenue',
    '93 Lantern Way',
  ],
  orgs: ['Aria Systems', 'Northwind Traders', 'Blue Meridian Labs'],
};

const PERSIAN = {
  people: [
    'پرویز کاویانی',
    'شبنم میرزایی',
    'کیانوش سلطانی',
    'مهتاب قاسمی',
    'بابک رحمانی',
    'فرزانه اکبری',
    'سهراب شجاعی',
    'آزاده نیک‌پور',
    'رستم دهقان',
    'بهار فتحی',
  ],
  cities: ['بوشهر', 'اردبیل', 'گرگان', 'سبزوار', 'خمین', 'مراغه'],
  streets: ['خیابان گلستان ۱۲', 'کوچه یاس ۴۸', 'بلوار دریا ۷'],
  orgs: ['شرکت آریا تک', 'بانک مهر', 'گروه پارس‌داده'],
};

const ARABIC = {
  people: [
    'سلطان النجار',
    'جنى الحلبي',
    'بشار الطرابلسي',
    'لينا السباعي',
    'مازن الرشيدي',
    'ديمة المنصوري',
    'عدنان الغامدي',
    'روان الشهري',
    'فارس الجابري',
    'هديل العبيدي',
  ],
  cities: ['حلب', 'الموصل', 'أسوان', 'المنيا', 'سوسة', 'وجدة', 'صلالة'],
  streets: ['شارع النخيل ١٢', 'طريق البحر ٤٨', 'حي الزهور ٧'],
  orgs: ['مؤسسة النور', 'شركة الفرات', 'مجموعة الأمل'],
};

function addEntity(
  entities: Document['entities'],
  text: string,
  type: string,
  value: string,
): void {
  const start = text.indexOf(value);
  if (start < 0) throw new Error(`value not in text: ${value}`);
  // Only the first occurrence is labelled; the generator never repeats a
  // value inside one document.
  entities.push({ type, value, start, end: start + value.length });
}

function document(
  id: string,
  language: Language,
  parts: string[],
  labels: Array<[string, string]>,
  negative = false,
): Document {
  const text = parts.join('');
  const entities: Document['entities'] = [];
  for (const [type, value] of labels) addEntity(entities, text, type, value);
  return { id, language, text, entities, negative };
}

function english(index: number): Document {
  const person = ENGLISH.people[index % ENGLISH.people.length];
  const city = ENGLISH.cities[index % ENGLISH.cities.length];
  const street = ENGLISH.streets[index % ENGLISH.streets.length];
  const org = ENGLISH.orgs[index % ENGLISH.orgs.length];
  const email = `contact.${index}@example.com`;
  const phone = `+91 98450 ${String(10000 + index).slice(-5)}`;
  const card = '4111 1111 1111 1111';
  const template = index % 5;
  if (template === 0) {
    return document(
      `en-${index}`,
      'en',
      [
        `Hello, my name is ${person} and I live in ${city}. `,
        `Reach me at ${email} or ${phone}.`,
      ],
      [
        ['PERSON', person],
        ['LOCATION', city],
        ['EMAIL_ADDRESS', email],
        ['PHONE_NUMBER', phone],
      ],
    );
  }
  if (template === 1) {
    return document(
      `en-${index}`,
      'en',
      [`Please ship the invoice to ${street}, ${city}. Card on file: ${card}.`],
      [
        ['ADDRESS', street],
        ['LOCATION', city],
        ['CREDIT_CARD', card],
      ],
    );
  }
  if (template === 2) {
    return document(
      `en-${index}`,
      'en',
      [`${person} works at ${org} in ${city}. Aadhaar 9876 5432 1098.`],
      [
        ['PERSON', person],
        ['ORGANIZATION', org],
        ['LOCATION', city],
        ['IN_AADHAAR', '9876 5432 1098'],
      ],
    );
  }
  if (template === 3) {
    return document(
      `en-${index}`,
      'en',
      [`No personal data here: order #${digits(6)} shipped on 2026-12-19.`],
      [],
      true,
    );
  }
  return document(
    `en-${index}`,
    'en',
    [
      `Customer ${person} (${email}) reported an outage at 203.0.113.${index % 250}. `,
      `IBAN GB82WEST12345698765432.`,
    ],
    [
      ['PERSON', person],
      ['EMAIL_ADDRESS', email],
      ['IP_ADDRESS', `203.0.113.${index % 250}`],
      ['IBAN_CODE', 'GB82WEST12345698765432'],
    ],
  );
}

function persian(index: number): Document {
  const person = PERSIAN.people[index % PERSIAN.people.length];
  const city = PERSIAN.cities[index % PERSIAN.cities.length];
  const street = PERSIAN.streets[index % PERSIAN.streets.length];
  const org = PERSIAN.orgs[index % PERSIAN.orgs.length];
  const email = `user.${index}@example.com`;
  const phone = `+98 912 ${String(100 + index).slice(-3)} 4567`;
  const template = index % 4;
  if (template === 0) {
    return document(
      `fa-${index}`,
      'fa',
      [
        `سلام، نام من ${person} است و در ${city} زندگی می‌کنم. `,
        `ایمیل: ${email}`,
      ],
      [
        ['PERSON', person],
        ['LOCATION', city],
        ['EMAIL_ADDRESS', email],
      ],
    );
  }
  if (template === 1) {
    return document(
      `fa-${index}`,
      'fa',
      [`آدرس: ${street}، ${city}. شماره تماس: ${phone}`],
      [
        ['ADDRESS', street],
        ['LOCATION', city],
        ['PHONE_NUMBER', phone],
      ],
    );
  }
  if (template === 2) {
    return document(
      `fa-${index}`,
      'fa',
      [`${person} در ${org} واقع در ${city} کار می‌کند.`],
      [
        ['PERSON', person],
        ['ORGANIZATION', org],
        ['LOCATION', city],
      ],
    );
  }
  return document(
    `fa-${index}`,
    'fa',
    [`سفارش شماره ${digits(6)} در تاریخ ۱۴۰۵/۰۹/۲۸ ثبت شد.`],
    [],
    true,
  );
}

function arabic(index: number): Document {
  const person = ARABIC.people[index % ARABIC.people.length];
  const city = ARABIC.cities[index % ARABIC.cities.length];
  const street = ARABIC.streets[index % ARABIC.streets.length];
  const org = ARABIC.orgs[index % ARABIC.orgs.length];
  const email = `user.${index}@example.com`;
  const phone = `+971 50 ${String(100 + index).slice(-3)} 4567`;
  const template = index % 4;
  if (template === 0) {
    return document(
      `ar-${index}`,
      'ar',
      [`مرحباً، اسمي ${person} وأعيش في ${city}. `, `البريد: ${email}`],
      [
        ['PERSON', person],
        ['LOCATION', city],
        ['EMAIL_ADDRESS', email],
      ],
    );
  }
  if (template === 1) {
    return document(
      `ar-${index}`,
      'ar',
      [`العنوان: ${street}، ${city}. هاتف: ${phone}`],
      [
        ['ADDRESS', street],
        ['LOCATION', city],
        ['PHONE_NUMBER', phone],
      ],
    );
  }
  if (template === 2) {
    return document(
      `ar-${index}`,
      'ar',
      [`${person} يعمل في ${org} في ${city}.`],
      [
        ['PERSON', person],
        ['ORGANIZATION', org],
        ['LOCATION', city],
      ],
    );
  }
  return document(
    `ar-${index}`,
    'ar',
    [`طلب رقم ${digits(6)} بتاريخ 2026/12/19.`],
    [],
    true,
  );
}

function mixed(index: number): Document {
  const person = PERSIAN.people[(index + 3) % PERSIAN.people.length];
  const englishPerson = ENGLISH.people[(index + 5) % ENGLISH.people.length];
  const city = PERSIAN.cities[(index + 1) % PERSIAN.cities.length];
  const email = `mixed.${index}@example.com`;
  return document(
    `mixed-${index}`,
    'mixed',
    [
      `${person} and ${englishPerson} met in ${city}. `,
      `Follow up at ${email}.`,
    ],
    [
      ['PERSON', person],
      ['PERSON', englishPerson],
      ['LOCATION', city],
      ['EMAIL_ADDRESS', email],
    ],
  );
}

const documents: Document[] = [];
for (let index = 0; index < 100; index += 1) documents.push(english(index));
for (let index = 0; index < 100; index += 1) documents.push(persian(index));
for (let index = 0; index < 100; index += 1) documents.push(arabic(index));
for (let index = 0; index < 20; index += 1) documents.push(mixed(index));

const target = resolve(process.cwd(), 'bench/ner-eval/corpus.jsonl');
writeFileSync(
  target,
  `${documents.map((entry) => JSON.stringify(entry)).join('\n')}\n`,
);
console.log(
  `Wrote ${documents.length} documents (${documents.reduce(
    (sum, entry) => sum + entry.entities.length,
    0,
  )} labelled entities) to ${target}`,
);
