import { PatternRecognizer } from './pattern-recognizer';

/**
 * Middle East / North Africa recognizer pack.
 *
 * Gazetteer and pattern based (no statistical model): it improves recall for
 * common Persian/Arabic names and cities and Gulf phone formats, but it
 * cannot generalize to unseen names the way a trained NER model would.
 */

const PERSIAN_CITIES = [
  'تهران',
  'اصفهان',
  'مشهد',
  'شیراز',
  'تبریز',
  'کرج',
  'اهواز',
  'قم',
  'کرمانشاه',
  'رشت',
  'زاهدان',
  'یزد',
  'همدان',
  'ارومیه',
  'ساری',
  'بندرعباس',
  'کرمان',
  'قزوین',
  'سنندج',
  'خرم‌آباد',
];

const ARABIC_CITIES = [
  'دبي',
  'أبوظبي',
  'الرياض',
  'جدة',
  'مكة',
  'المدينة',
  'القاهرة',
  'الإسكندرية',
  'بيروت',
  'دمشق',
  'بغداد',
  'عمان',
  'الدوحة',
  'الكويت',
  'مسقط',
  'المنامة',
  'صنعاء',
  'الخرطوم',
  'تونس',
  'الجزائر',
  'الرباط',
  'طرابلس',
];

const PERSIAN_FIRST_NAMES = [
  'آرزو',
  'آرش',
  'آرمان',
  'آیدا',
  'احمد',
  'امیر',
  'امیرحسین',
  'بهنام',
  'پریسا',
  'پویا',
  'حسین',
  'خسرو',
  'داریوش',
  'راضیه',
  'رضا',
  'زهرا',
  'سارا',
  'سمیرا',
  'سینا',
  'شهرام',
  'علی',
  'فرهاد',
  'کاوه',
  'کیوان',
  'گلنار',
  'لیلا',
  'محمدرضا',
  'مریم',
  'مهدی',
  'مینا',
  'نازنین',
  'نرگس',
  'نیما',
  'هما',
  'هومن',
  'یاسمن',
];

const PERSIAN_LAST_NAMES = [
  'احمدی',
  'اسدی',
  'امینی',
  'بهرامی',
  'پورمحمد',
  'جعفری',
  'حسینی',
  'خسروی',
  'رضایی',
  'زارعی',
  'سعیدی',
  'شریفی',
  'صادقی',
  'طاهری',
  'عباسی',
  'کریمی',
  'محمدی',
  'موسوی',
  'نوری',
  'هاشمی',
];

const ARABIC_FIRST_NAMES = [
  'أحمد',
  'علي',
  'خالد',
  'مريم',
  'فاطمة',
  'سلمى',
  'عمر',
  'يوسف',
  'نور',
  'ليلى',
  'حسن',
  'حسين',
  'سعيد',
  'كريم',
  'هدى',
  'رنا',
  'زياد',
  'سامي',
  'منى',
  'طارق',
];

const ARABIC_LAST_NAMES = [
  'المصري',
  'السعودي',
  'العراقي',
  'اللبناني',
  'الأحمد',
  'الخالد',
  'العمري',
  'الحسيني',
  'القحطاني',
  'العتيبي',
  'الشامي',
  'المغربي',
  'الجزائري',
  'الفارسي',
  'الهاشمي',
];

const PERSIAN_HONORIFICS = [
  'آقای',
  'خانم',
  'جناب',
  'سرکار',
  'دکتر',
  'مهندس',
  'استاد',
  'کاربر',
];

const ARABIC_HONORIFICS = [
  'السيد',
  'السيدة',
  'الدكتور',
  'المهندس',
  'الأستاذ',
  'المستخدم',
];

const DIGIT = '[0-9۰-۹٠-٩]';
const LETTER = '\\p{L}\\u200c';

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function alternation(values: string[]): string {
  return [...values]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegex)
    .join('|');
}

function bounded(values: string[]): string {
  return `(?<![${LETTER}])(?:${alternation(values)})(?![${LETTER}])`;
}

function fullName(firstNames: string[], lastNames: string[]): string {
  return `(?:${alternation(firstNames)})[ ]+(?:${alternation(lastNames)})`;
}

export function createMenaLocationRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'MenaLocationRecognizer',
    'LOCATION',
    [
      {
        name: 'mena_city',
        regex: new RegExp(bounded([...PERSIAN_CITIES, ...ARABIC_CITIES]), 'u'),
        score: 0.7,
      },
    ],
    ['آدرس', 'نشانی', 'شهر', 'در', 'في', 'address', 'city', 'location'],
  );
}

export function createGulfPhoneRecognizer(): PatternRecognizer {
  const countryCodes = [
    '971',
    '966',
    '974',
    '973',
    '968',
    '965',
    '962',
    '961',
    '964',
    '20',
    '98',
  ].join('|');
  return new PatternRecognizer(
    'GulfPhoneRecognizer',
    'PHONE_NUMBER',
    [
      {
        name: 'international_mena_phone',
        regex: new RegExp(
          `\\+(?:${countryCodes})[\\s-]?${DIGIT}{2,4}(?:[\\s-]?${DIGIT}{3,4}){2,3}(?!${DIGIT})`,
        ),
        score: 0.7,
      },
    ],
    ['هاتف', 'تلفن', 'موبایل', 'همراه', 'phone', 'mobile', 'tel', 'call'],
  );
}

export function createPersianPersonRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'PersianPersonRecognizer',
    'PERSON',
    [
      {
        name: 'persian_name',
        regex: new RegExp(
          `(?<![${LETTER}])(?:(?:${alternation(PERSIAN_HONORIFICS)})[ ]+)?${fullName(PERSIAN_FIRST_NAMES, PERSIAN_LAST_NAMES)}(?![${LETTER}])`,
          'u',
        ),
        score: 0.7,
      },
    ],
    ['نام', 'کاربر', 'مشتری', 'name', 'user', 'customer'],
  );
}

export function createArabicPersonRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'ArabicPersonRecognizer',
    'PERSON',
    [
      {
        name: 'arabic_name',
        regex: new RegExp(
          `(?<![${LETTER}])(?:(?:${alternation(ARABIC_HONORIFICS)})[ ]+)?${fullName(ARABIC_FIRST_NAMES, ARABIC_LAST_NAMES)}(?![${LETTER}])`,
          'u',
        ),
        score: 0.7,
      },
    ],
    ['اسم', 'المستخدم', 'العميل', 'name', 'user', 'customer'],
  );
}

/** All MENA (Persian/Arabic) recognizers. */
export function createMenaRecognizers(): PatternRecognizer[] {
  return [
    createMenaLocationRecognizer(),
    createGulfPhoneRecognizer(),
    createPersianPersonRecognizer(),
    createArabicPersonRecognizer(),
  ];
}
