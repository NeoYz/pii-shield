import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { SettingsRepository } from '../settings/settings.repository';
import { AuditService } from '../audit/audit.service';
import { UpdateAppearanceDto, UpdatePlanDto } from './platform.dto';
import {
  DEFAULT_APPEARANCE,
  DEFAULT_PLAN,
  DEPLOYMENT_PRESETS,
  DeploymentPreset,
  parsePlatformSettings,
  PlatformSettings,
  Edition,
  PlatformAppearance,
  PlatformBranding,
  PlatformFeatures,
  PlatformInfo,
  PlatformPlan,
} from './platform.models';

const APPEARANCE_KEY = 'platform.appearance';
const PLAN_KEY = 'platform.plan';
const SETTINGS_KEY = 'platform.settings';

/**
 * Edition-aware platform settings:
 *
 * - community (ce): always the default appearance
 * - cloud: platform branding always applies
 * - enterprise (ee): branding only when plan.customAppearanceEnabled
 */
@Injectable()
export class PlatformService {
  constructor(
    private readonly settingsRepository: SettingsRepository,
    private readonly audit: AuditService,
  ) {}

  get edition(): Edition {
    const value = (process.env.PII_SHIELD_EDITION ?? 'ce').toLowerCase();
    return value === 'ee' || value === 'cloud' ? value : 'ce';
  }

  get appearance(): PlatformAppearance {
    return {
      ...DEFAULT_APPEARANCE,
      ...this.readJson<Partial<PlatformAppearance>>(APPEARANCE_KEY, {}),
    };
  }

  get plan(): PlatformPlan {
    return {
      ...DEFAULT_PLAN,
      ...this.readJson<Partial<PlatformPlan>>(PLAN_KEY, {}),
    };
  }

  get features(): PlatformFeatures {
    const edition = this.edition;
    return {
      customAppearance:
        edition === 'cloud'
          ? true
          : edition === 'ee'
            ? this.plan.customAppearanceEnabled
            : false,
    };
  }

  get branding(): PlatformBranding {
    const custom = this.features.customAppearance;
    return {
      ...(custom ? this.appearance : DEFAULT_APPEARANCE),
      isCustom: custom,
    };
  }

  get settings(): PlatformSettings {
    return parsePlatformSettings(this.settingsRepository.get(SETTINGS_KEY));
  }

  get presets(): DeploymentPreset[] {
    return DEPLOYMENT_PRESETS;
  }

  getPlatform(): PlatformInfo {
    return {
      edition: this.edition,
      plan: this.plan,
      appearance: this.appearance,
      branding: this.branding,
      features: this.features,
      settings: this.settings,
      presets: this.presets,
    };
  }

  updateSettings(dto: Partial<PlatformSettings>, actor: string): PlatformInfo {
    const next: PlatformSettings = {
      ...this.settings,
      ...Object.fromEntries(
        Object.entries(dto).filter(([, value]) => value !== undefined),
      ),
    };
    this.settingsRepository.set(SETTINGS_KEY, JSON.stringify(next));
    this.audit.record(
      'PLATFORM_SETTINGS_UPDATED',
      'platform',
      'settings',
      next,
      actor,
    );
    return this.getPlatform();
  }

  applyPreset(presetId: string, actor: string): PlatformInfo {
    const preset = DEPLOYMENT_PRESETS.find((item) => item.id === presetId);
    if (!preset) {
      throw new BadRequestException(`Unknown preset '${presetId}'.`);
    }
    this.settingsRepository.set(SETTINGS_KEY, JSON.stringify(preset.settings));
    this.audit.record(
      'PLATFORM_PRESET_APPLIED',
      'platform',
      preset.id,
      preset.settings,
      actor,
    );
    return this.getPlatform();
  }

  updateAppearance(dto: UpdateAppearanceDto, actor: string): PlatformInfo {
    this.assertFeature('customAppearance');
    const next: PlatformAppearance = { ...this.appearance };
    for (const [key, value] of Object.entries(dto)) {
      if (value !== undefined) next[key as keyof PlatformAppearance] = value;
    }
    this.settingsRepository.set(APPEARANCE_KEY, JSON.stringify(next));
    this.audit.record(
      'PLATFORM_APPEARANCE_UPDATED',
      'platform',
      'appearance',
      next,
      actor,
    );
    return this.getPlatform();
  }

  updatePlan(dto: UpdatePlanDto, actor: string): PlatformInfo {
    if (this.edition === 'ce') {
      throw new HttpException(
        {
          message: 'Plans are not available in the Community edition.',
          statusCode: 402,
        },
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
    const next: PlatformPlan = { ...this.plan, ...dto };
    this.settingsRepository.set(PLAN_KEY, JSON.stringify(next));
    this.audit.record(
      'PLATFORM_PLAN_UPDATED',
      'platform',
      this.edition,
      next,
      actor,
    );
    return this.getPlatform();
  }

  private assertFeature(feature: keyof PlatformFeatures): void {
    if (this.features[feature]) return;
    throw new HttpException(
      {
        message: `Feature '${feature}' is not enabled for this edition`,
        error: 'Payment Required',
        statusCode: 402,
      },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }

  private readJson<T>(key: string, fallback: T): T {
    const raw = this.settingsRepository.get(key);
    if (!raw) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
}
