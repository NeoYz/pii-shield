export type Edition = 'ce' | 'ee' | 'cloud';

export interface PlatformPlan {
  customAppearanceEnabled: boolean;
}

export interface PlatformAppearance {
  websiteName: string;
  primaryColor: string;
  logoIconUrl: string;
  fullLogoUrl: string;
  favIconUrl: string;
}

export interface PlatformBranding extends PlatformAppearance {
  isCustom: boolean;
}

export interface PlatformFeatures {
  customAppearance: boolean;
}

export interface PlatformSettings {
  defaultLanguage: string;
  currency: string;
  regionPack: string;
}

export interface DeploymentPreset {
  id: string;
  name: string;
  description: string;
  settings: PlatformSettings;
}

export interface PlatformInfo {
  edition: Edition;
  plan: PlatformPlan;
  appearance: PlatformAppearance;
  branding: PlatformBranding;
  features: PlatformFeatures;
  settings: PlatformSettings;
  presets: DeploymentPreset[];
}

export const DEFAULT_APPEARANCE: PlatformAppearance = {
  websiteName: 'PII Shield',
  primaryColor: '#6e41e2',
  logoIconUrl: '',
  fullLogoUrl: '',
  favIconUrl: '',
};

export const DEFAULT_PLAN: PlatformPlan = {
  customAppearanceEnabled: false,
};

export const DEFAULT_PLATFORM_SETTINGS: PlatformSettings = {
  defaultLanguage: 'en',
  currency: 'USD',
  regionPack: 'generic',
};

export const REGION_PACKS = ['generic', 'in', 'us', 'eu', 'ir'] as const;

export const DEPLOYMENT_PRESETS: DeploymentPreset[] = [
  {
    id: 'india-bank',
    name: 'India Bank',
    description: 'English UI, INR pricing, India PII pack.',
    settings: { defaultLanguage: 'en', currency: 'INR', regionPack: 'in' },
  },
  {
    id: 'eu-saas',
    name: 'EU SaaS',
    description: 'English UI, EUR pricing, EU PII pack.',
    settings: { defaultLanguage: 'en', currency: 'EUR', regionPack: 'eu' },
  },
  {
    id: 'us-support',
    name: 'US Support',
    description: 'English UI, USD pricing, US PII pack.',
    settings: { defaultLanguage: 'en', currency: 'USD', regionPack: 'us' },
  },
  {
    id: 'iran-enterprise',
    name: 'Iran Enterprise',
    description: 'Persian UI, IRR pricing, generic PII pack.',
    settings: { defaultLanguage: 'fa', currency: 'IRR', regionPack: 'ir' },
  },
  {
    id: 'self-hosted-default',
    name: 'Self-hosted default',
    description: 'English UI, USD pricing, generic pack.',
    settings: { ...DEFAULT_PLATFORM_SETTINGS },
  },
];

export function parsePlatformSettings(raw: string | null): PlatformSettings {
  if (!raw) return { ...DEFAULT_PLATFORM_SETTINGS };
  try {
    return {
      ...DEFAULT_PLATFORM_SETTINGS,
      ...(JSON.parse(raw) as Partial<PlatformSettings>),
    };
  } catch {
    return { ...DEFAULT_PLATFORM_SETTINGS };
  }
}
