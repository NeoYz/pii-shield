/**
 * Persian language pack for privacy-redact (passed at runtime - the package
 * ships en/hi only). Digit normalization lets its checksum rules run on
 * Persian/Arabic-Indic numerals; labels and cues are Persian.
 */
export const PERSIAN_LANGUAGE_PACK = {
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
