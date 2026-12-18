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
