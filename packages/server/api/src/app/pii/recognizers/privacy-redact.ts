import { Recognizer, RecognizerResult } from '@pii-shield/core';
import { PERSIAN_LANGUAGE_PACK } from './privacy-redact-fa-pack';

interface PrivacyRedactHit {
  type: string;
  start: number;
  end: number;
  confidence: number;
}

interface PrivacyRedactDetector {
  findSensitive: (text: string) => PrivacyRedactHit[];
}

interface PrivacyRedactModule {
  createDetector: (scope: {
    regions: string[];
    languages: Array<string | Record<string, unknown>>;
  }) => PrivacyRedactDetector;
}

const dynamicImport = new Function('specifier', 'return import(specifier)') as (
  specifier: string,
) => Promise<unknown>;

let loaded: PrivacyRedactModule | null = null;

/**
 * Load the ESM-only `privacy-redact` package (called once at start-up).
 * Its text detectors are pure JS and run on the server without browser deps.
 */
export async function initPrivacyRedact(): Promise<void> {
  if (loaded) return;
  loaded = (await dynamicImport('privacy-redact')) as PrivacyRedactModule;
}

export function isPrivacyRedactReady(): boolean {
  return loaded !== null;
}

const ENTITY_BY_TYPE: Record<string, string> = {
  card: 'CREDIT_CARD',
  ssn: 'US_SSN',
  aadhaar: 'IN_AADHAAR',
  pan: 'IN_PAN',
  email: 'EMAIL_ADDRESS',
  phone: 'PHONE_NUMBER',
  address: 'ADDRESS',
  account: 'BANK_ACCOUNT',
  dob: 'DATE_TIME',
  secret: 'SECRET',
};

const REGIONS_BY_PACK: Record<string, string[]> = {
  generic: ['US', 'CA', 'GB', 'IN', 'IR'],
  in: ['IN'],
  us: ['US'],
  eu: ['GB'],
  ir: ['IR'],
};

export const PRIVACY_REDACT_ENTITY_TYPES = [
  ...new Set([...Object.values(ENTITY_BY_TYPE), 'IR_NATIONAL_ID']),
];

/** `ssn` is a generic national-ID bucket: type it per region. */
function entityTypeFor(category: string, pack: string): string | undefined {
  if (category === 'ssn') return pack === 'ir' ? 'IR_NATIONAL_ID' : 'US_SSN';
  return ENTITY_BY_TYPE[category];
}

/**
 * Exposes privacy-redact's locale-aware detectors (regions + checksums) as a
 * regular synchronous recognizer in the PII Shield pipeline.
 */
export function createPrivacyRedactRecognizer(
  options: {
    regionPack?: () => string;
  } = {},
): Recognizer {
  const detectors = new Map<string, PrivacyRedactDetector>();

  const getDetector = (
    module: PrivacyRedactModule,
    pack: string,
  ): PrivacyRedactDetector => {
    const cached = detectors.get(pack);
    if (cached) return cached;
    let detector: PrivacyRedactDetector;
    try {
      detector = module.createDetector({
        regions: REGIONS_BY_PACK[pack] ?? REGIONS_BY_PACK.generic,
        languages: ['en', PERSIAN_LANGUAGE_PACK],
      });
    } catch {
      detector = module.createDetector({
        regions: REGIONS_BY_PACK[pack] ?? REGIONS_BY_PACK.generic,
        languages: ['en'],
      });
    }
    detectors.set(pack, detector);
    return detector;
  };

  return {
    name: 'PrivacyRedactRecognizer',
    supportedEntity: 'PRIVACY_REDACT',
    supportedEntities: PRIVACY_REDACT_ENTITY_TYPES,
    context: [],
    analyze(text: string): RecognizerResult[] {
      const module = loaded;
      if (!module) return [];
      const pack = options.regionPack?.() ?? 'generic';
      const detector = getDetector(module, pack);
      const results: RecognizerResult[] = [];
      for (const hit of detector.findSensitive(text)) {
        const entityType = entityTypeFor(hit.type, pack);
        if (!entityType) continue;
        results.push({
          entityType,
          start: hit.start,
          end: hit.end,
          score: hit.confidence,
          recognizer: 'PrivacyRedactRecognizer',
          metadata: { category: hit.type },
        });
      }
      return results;
    },
  };
}
