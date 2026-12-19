import { PatternRecognizer } from './pattern-recognizer';

/* ------------------------------------------------------------------------- */
/* AADHAAR                                                                    */
/* ------------------------------------------------------------------------- */

export function createAadhaarRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'InAadhaarRecognizer',
    'IN_AADHAAR',
    [
      // 9876 5432 1098
      {
        name: 'in_aadhaar_spaces',
        regex: /(?<!\d )\b[2-9]\d{3}\s\d{4}\s\d{4}\b(?!\s\d)/,
        score: 0.85,
      },
      // 9876-5432-1098
      {
        name: 'in_aadhaar_hyphens',
        regex: /(?<!\d-)\b[2-9]\d{3}-\d{4}-\d{4}\b(?!-\d)/,
        score: 0.85,
      },
      // 987654321098
      { name: 'in_aadhaar_no_separator', regex: /\b[2-9]\d{11}\b/, score: 0.3 },
    ],
    ['aadhaar', 'aadhar', 'uidai', 'uid'],
  );
}

/* ------------------------------------------------------------------------- */
/* PAN (improved: validated holder-type + generic)                            */
/* ------------------------------------------------------------------------- */

export function createPanRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'InPanRecognizer',
    'IN_PAN',
    [
      {
        name: 'in_pan_validated',
        regex: /\b[A-Z]{3}[ABCFGHJLPT][A-Z]\d{4}[A-Z]\b/,
        score: 0.85,
      },
      {
        name: 'in_pan_generic',
        regex: /\b[A-Za-z]{5}\d{4}[A-Za-z]\b/,
        score: 0.4,
      },
    ],
    [
      'pan',
      'permanent account number',
      'pan card',
      'pan no',
      'pan number',
      'income tax',
      'tax',
      'taxpayer',
      'itd',
      'kyc',
    ],
  );
}

/* ------------------------------------------------------------------------- */
/* UPI ID                                                                     */
/* ------------------------------------------------------------------------- */

const UPI_HANDLES = [
  'upi',
  'ybl',
  'ibl',
  'axl',
  'okhdfcbank',
  'oksbi',
  'okicici',
  'okaxis',
  'paytm',
  'ptm',
  'ptyes',
  'ptaxis',
  'ptsbi',
  'pthdfc',
  'apl',
  'yapl',
  'rapl',
  'sbi',
  'icici',
  'hdfcbank',
  'axisbank',
  'kotak',
  'yesbank',
  'pnb',
  'boi',
  'unionbank',
  'canarabank',
  'indianbank',
  'iob',
  'idbi',
  'rbl',
  'aubank',
  'federal',
  'indus',
  'hsbc',
  'dbs',
  'sc',
  'citi',
  'deutsche',
  'barb',
  'freecharge',
  'airtel',
  'jio',
  'ikwik',
  'abfspay',
  'fam',
  'yesfam',
  'sliceaxis',
  'axisb',
  'jupiteraxis',
  'tapicici',
  'waaxis',
  'wahdfcbank',
  'nsdl',
  'kbl',
  'kvb',
  'dlb',
  'tmb',
  'dcb',
  'equitas',
  'bandhan',
  'idfc',
  'idfcfirst',
];

export function createUpiRecognizer(): PatternRecognizer {
  const handles = UPI_HANDLES.join('|');
  return new PatternRecognizer(
    'InUpiIdRecognizer',
    'IN_UPI_ID',
    [
      {
        name: 'in_upi_id',
        regex: new RegExp(
          `\\b[a-zA-Z0-9][a-zA-Z0-9._]{0,255}@(?:${handles})\\b(?!\\.\\w)`,
        ),
        score: 0.7,
      },
    ],
    [
      'upi',
      'vpa',
      'pay',
      'payment',
      'transfer',
      'send',
      'receive',
      'gpay',
      'google pay',
      'phonepe',
      'paytm',
      'bhim',
      'wallet',
      'merchant',
      'qr',
      'scan',
      'collect',
      'request',
    ],
  );
}

/* ------------------------------------------------------------------------- */
/* PIN CODE                                                                   */
/* ------------------------------------------------------------------------- */

export function createPinCodeRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'InPinCodeRecognizer',
    'IN_PIN_CODE',
    [
      { name: 'in_pin_code_standard', regex: /\b[1-8]\d{5}\b/, score: 0.6 },
      {
        name: 'in_pin_code_space',
        regex: /\b[1-8]\d{2}\s\d{3}\b/,
        score: 0.65,
      },
    ],
    [
      'pin',
      'postal',
      'zip',
      'pincode',
      'postcode',
      'post office',
      'post code',
      'address',
      'addr',
      'residence',
      'residential',
      'enclave',
      'nagar',
      'colony',
      'layout',
      'sector',
      'vihar',
      'puram',
      'kunj',
      'marg',
      'bagh',
      'chowk',
      'city',
      'town',
      'village',
      'district',
      'taluk',
    ],
  );
}

/* ------------------------------------------------------------------------- */
/* DRIVING LICENSE                                                            */
/* ------------------------------------------------------------------------- */

const STATE_CODES =
  'AN|AP|AR|AS|BR|CG|CH|DD|DL|GA|GJ|HP|HR|JH|JK|KA|KL|LA|LD|MH|ML|MN|MP|MZ|NL|OD|PB|PY|RJ|SK|TN|TR|TS|UK|UP|WB';

export function createDrivingLicenseRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'InDrivingLicenseRecognizer',
    'IN_DRIVING_LICENSE',
    [
      {
        name: 'in_dl_spaces',
        regex: new RegExp(
          `\\b(?:${STATE_CODES})\\s\\d{2}\\s\\d{4}\\s\\d{7}\\b`,
        ),
        score: 0.85,
      },
      {
        name: 'in_dl_hyphens',
        regex: new RegExp(`\\b(?:${STATE_CODES})-\\d{2}-\\d{4}-\\d{7}\\b`),
        score: 0.85,
      },
      {
        name: 'in_dl_no_separator',
        regex: new RegExp(`\\b(?:${STATE_CODES})\\d{2}\\d{4}\\d{7}\\b`),
        score: 0.6,
      },
    ],
    ['driving', 'license', 'licence', 'dl'],
  );
}

/* ------------------------------------------------------------------------- */
/* GSTIN                                                                      */
/* ------------------------------------------------------------------------- */

export function createGstinRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'InGstinRecognizer',
    'IN_GSTIN',
    [
      {
        name: 'in_gstin',
        regex: /\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/,
        score: 0.85,
      },
    ],
    ['gst', 'gstin', 'tax', 'invoice'],
  );
}

/* ------------------------------------------------------------------------- */
/* IFSC                                                                       */
/* ------------------------------------------------------------------------- */

export function createIfscRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'InIfscRecognizer',
    'IN_IFSC',
    [
      {
        name: 'ifsc_standard',
        regex: /\b[A-Za-z]{4}0[A-Za-z0-9]{6}\b/,
        score: 0.5,
      },
    ],
    ['ifsc', 'neft', 'rtgs', 'imps', 'branch', 'bank'],
  );
}

/* ------------------------------------------------------------------------- */
/* SWIFT / BIC                                                                */
/* ------------------------------------------------------------------------- */

export function createSwiftRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'SwiftBicRecognizer',
    'SWIFT_CODE',
    [
      {
        name: 'swift_bic_11',
        regex: /\b[A-Z]{6}[A-Z0-9]{2}[A-Z0-9]{3}\b/,
        score: 0.4,
      },
      { name: 'swift_bic_8', regex: /\b[A-Z]{6}[A-Z0-9]{2}\b/, score: 0.3 },
    ],
    [
      'swift',
      'bic',
      'wire',
      'correspondent',
      'intermediary',
      'nostro',
      'vostro',
      'remittance',
    ],
    { contextScore: 0.8 },
  );
}

/* ------------------------------------------------------------------------- */
/* BANK ACCOUNT                                                               */
/* ------------------------------------------------------------------------- */

export function createBankAccountRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'InBankAccountRecognizer',
    'IN_BANK_ACCOUNT',
    [{ name: 'in_bank_account', regex: /\b\d{9,18}\b/, score: 0.1 }],
    [
      'account',
      'a/c',
      'ac no',
      'acct',
      'passbook',
      'beneficiary',
      'ifsc',
      'neft',
      'rtgs',
      'imps',
    ],
    { contextScore: 0.85 },
  );
}

/* ------------------------------------------------------------------------- */
/* PASSPORT                                                                   */
/* ------------------------------------------------------------------------- */

export function createPassportRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'InPassportRecognizer',
    'IN_PASSPORT',
    [{ name: 'in_passport', regex: /\b[A-Z][0-9]{7}\b/, score: 0.3 }],
    ['passport', 'travel', 'visa', 'issued', 'nationality'],
  );
}

/* ------------------------------------------------------------------------- */
/* VEHICLE REGISTRATION                                                       */
/* ------------------------------------------------------------------------- */

export function createVehicleRegistrationRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'InVehicleRegistrationRecognizer',
    'IN_VEHICLE_REGISTRATION',
    [
      {
        name: 'in_vehicle_registration',
        regex: new RegExp(
          `\\b(?:${STATE_CODES})[\\s-]?\\d{1,2}[\\s-]?[A-Z]{1,3}[\\s-]?\\d{4}\\b`,
        ),
        score: 0.5,
      },
    ],
    ['vehicle', 'registration', 'rc', 'car', 'bike', 'plate', 'number'],
  );
}

/* ------------------------------------------------------------------------- */
/* VOTER ID                                                                   */
/* ------------------------------------------------------------------------- */

export function createVoterRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'InVoterRecognizer',
    'IN_VOTER',
    [{ name: 'in_voter', regex: /\b[A-Z]{3}[0-9]{7}\b/, score: 0.3 }],
    ['voter', 'election', 'epic', 'constituency'],
  );
}

/* ------------------------------------------------------------------------- */
/* BANKING CUSTOMER ID                                                        */
/* ------------------------------------------------------------------------- */

export function createCustomerIdRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'CustomerIdRecognizer',
    'CUSTOMER_ID',
    [{ name: 'customer_id_9digit', regex: /\b\d{9}\b/, score: 0.1 }],
    [
      'customer id',
      'customer number',
      'customer no',
      'cust id',
      'custid',
      'cust no',
      'cif',
      'cif number',
      'cif no',
      'net banking',
      'internet banking',
      'mobile banking',
      'login id',
      'user id',
      'banking id',
      'welcome kit',
      'welcome letter',
    ],
    { contextScore: 0.95 },
  );
}

/* ------------------------------------------------------------------------- */
/* APAAR (education ID)                                                       */
/* ------------------------------------------------------------------------- */

export function createApaarRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'InApaarRecognizer',
    'IN_APAAR',
    [{ name: 'in_apaar_standard', regex: /\b\d{12}\b/, score: 0.15 }],
    [
      'apaar',
      'academic bank of credits',
      'permanent education number',
      'student id',
      'student',
      'academic',
      'abc',
      'digilocker',
      'education',
      'enrollment',
      'school',
      'university',
      'college',
      'pen',
    ],
    { contextScore: 0.95 },
  );
}

/* ------------------------------------------------------------------------- */
/* PRAN (pension)                                                             */
/* ------------------------------------------------------------------------- */

export function createPranRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'InPranRecognizer',
    'IN_PRAN',
    [{ name: 'in_pran_standard', regex: /\b\d{12}\b/, score: 0.15 }],
    [
      'pran',
      'national pension',
      'nps',
      'pension',
      'retirement',
      'pfrda',
      'annuity',
      'tier i',
      'tier ii',
      'subscriber',
      'pension fund',
      'cra',
    ],
    { contextScore: 0.95 },
  );
}

/* ------------------------------------------------------------------------- */
/* CKYC                                                                       */
/* ------------------------------------------------------------------------- */

export function createCkycRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'InCkycRecognizer',
    'IN_CKYC',
    [
      { name: 'in_ckyc_prefixed', regex: /\b[LSO]\d{14}\b/, score: 0.5 },
      { name: 'in_ckyc_standard', regex: /\b\d{14}\b/, score: 0.3 },
    ],
    ['ckyc', 'central kyc', 'cersai', 'kin', 'kyc identifier'],
  );
}

/* ------------------------------------------------------------------------- */
/* GEO COORDINATES                                                            */
/* ------------------------------------------------------------------------- */

export function createGeoCoordinateRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'GeoCoordinateRecognizer',
    'GEO_COORDINATE',
    [
      {
        name: 'geo_dms',
        regex:
          /\b\d{1,3}\s*°\s*\d{1,2}\s*['′]\s*(?:\d{1,2}(?:\.\d+)?\s*["″]\s*)?[NSEWnsew]/,
        score: 0.85,
      },
      {
        name: 'geo_dd_labeled',
        regex:
          /(?:lat(?:itude)?|lon(?:gitude)?|lng)\s*[:=]\s*-?(?:1[0-8]\d|\d{1,2})\.\d{2,7}/i,
        score: 0.85,
      },
      {
        name: 'geo_dd_cardinal',
        regex: /(?<!\d)-?(?:1[0-8]\d|\d{1,2})\.\d{2,7}\s*°?\s*[NSEWnsew](?!\w)/,
        score: 0.75,
      },
      {
        name: 'geo_dd_pair',
        regex:
          /(?<!\d)-?(?:1[0-8]\d|\d{1,2})\.\d{2,7}\s*[,;]\s*-?(?:1[0-8]\d|\d{1,2})\.\d{2,7}(?!\d)/,
        score: 0.55,
        validate: (value) => {
          const numbers = (value.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
          if (numbers.length < 2) return true;
          const [lat, lon] = numbers;
          return lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
        },
      },
    ],
    [
      'latitude',
      'longitude',
      'lat',
      'lon',
      'lng',
      'coordinates',
      'coordinate',
      'coords',
      'coord',
      'geo',
      'geolocation',
      'gps',
      'location',
      'position',
      'geocode',
      'latlng',
      'latlong',
      'point',
      'waypoint',
      'marker',
      'geojson',
      'wgs84',
      'map',
      'bearing',
      'degrees',
    ],
  );
}

/* ------------------------------------------------------------------------- */
/* US BANK ACCOUNT                                                            */
/* ------------------------------------------------------------------------- */

export function createUsBankAccountRecognizer(): PatternRecognizer {
  return new PatternRecognizer(
    'UsBankAccountRecognizer',
    'US_BANK_NUMBER',
    [{ name: 'us_bank_account', regex: /\b[0-9]{8,17}\b/, score: 0.12 }],
    [
      'routing',
      'aba',
      'ach',
      'checking',
      'savings',
      'chase',
      'bank of america',
      'wells fargo',
      'citibank',
      'us bank',
      'wire',
      'swift',
      'account',
    ],
    { contextScore: 0.8 },
  );
}

/** All India-specific recognizers. */
export function createIndiaRecognizers(): PatternRecognizer[] {
  return [
    createAadhaarRecognizer(),
    createPanRecognizer(),
    createUpiRecognizer(),
    createPinCodeRecognizer(),
    createDrivingLicenseRecognizer(),
    createGstinRecognizer(),
    createIfscRecognizer(),
    createSwiftRecognizer(),
    createBankAccountRecognizer(),
    createPassportRecognizer(),
    createVehicleRegistrationRecognizer(),
    createVoterRecognizer(),
    createCustomerIdRecognizer(),
    createApaarRecognizer(),
    createPranRecognizer(),
    createCkycRecognizer(),
    createGeoCoordinateRecognizer(),
    createUsBankAccountRecognizer(),
  ];
}
