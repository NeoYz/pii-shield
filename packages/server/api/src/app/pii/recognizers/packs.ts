export type RegionPackId = 'generic' | 'in' | 'us' | 'eu';

export interface RegionPack {
  id: RegionPackId;
  name: string;
  description: string;
}

export const REGION_PACKS: RegionPack[] = [
  { id: 'generic', name: 'Generic', description: 'Every built-in recognizer.' },
  {
    id: 'in',
    name: 'India',
    description: 'Generic plus India-specific identifiers.',
  },
  {
    id: 'us',
    name: 'United States',
    description: 'Generic plus US identifiers.',
  },
  { id: 'eu', name: 'Europe', description: 'Generic plus EU identifiers.' },
];

const REGION_BY_ENTITY: Record<string, RegionPackId> = {
  IN_AADHAAR: 'in',
  IN_PAN: 'in',
  IN_UPI_ID: 'in',
  IN_PIN_CODE: 'in',
  IN_DRIVING_LICENSE: 'in',
  IN_GSTIN: 'in',
  IN_IFSC: 'in',
  IN_BANK_ACCOUNT: 'in',
  IN_PASSPORT: 'in',
  IN_VEHICLE_REGISTRATION: 'in',
  IN_VOTER: 'in',
  CUSTOMER_ID: 'in',
  IN_APAAR: 'in',
  IN_PRAN: 'in',
  IN_CKYC: 'in',
  US_SSN: 'us',
  US_ITIN: 'us',
  US_EIN: 'us',
  US_BANK_NUMBER: 'us',
  IBAN_CODE: 'eu',
  EU_VAT: 'eu',
  UK_NINO: 'eu',
};

/**
 * `generic` keeps every recognizer (backwards compatible), a specific region
 * keeps generic ones plus its own.
 */
export function entityAllowedInPack(
  entityType: string,
  pack: RegionPackId,
): boolean {
  if (pack === 'generic') return true;
  const region = REGION_BY_ENTITY[entityType];
  return region === undefined || region === pack;
}

export function isRegionPack(value: string): value is RegionPackId {
  return REGION_PACKS.some((pack) => pack.id === value);
}
