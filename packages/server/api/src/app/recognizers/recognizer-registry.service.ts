import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { PiiService } from '../pii/pii.service';
import { TenantService } from '../projects/tenant.service';
import { SettingsRepository } from '../settings/settings.repository';
import { parsePlatformSettings } from '../platform/platform.models';
import { entityAllowedInPack, RegionPackId } from '../pii/recognizers/packs';
import { Recognizer } from '../pii/engine/types';
import {
  buildCustomRecognizer,
  CustomRecognizerConfig,
} from '../pii/recognizers/custom';
import { PatternRecognizer } from '../pii/recognizers/pattern-recognizer';
import { PatternDefinition } from '../pii/recognizers/pattern-recognizer';
import { AuditService } from '../audit/audit.service';
import { CustomRecognizersRepository } from '../custom-recognizers/custom-recognizers.repository';
import { CustomPatternDto } from '../custom-recognizers/custom-recognizers.dto';
import {
  RecognizerOverridesRepository,
  RecognizerOverrideRecord,
} from './recognizer-overrides.repository';
import {
  RecognizerView,
  UpdateRecognizerOverrideDto,
} from './recognizer-registry.dto';

/**
 * Composes the effective recognizer registry:
 *
 *   built-in + YAML recognizers  →  per-recognizer overrides (admin panel)
 *   custom recognizers (SQLite)  →  appended
 *
 * Every admin change calls `refresh()`, so the engine immediately reflects it.
 */
@Injectable()
export class RecognizerRegistryService implements OnModuleInit {
  private readonly logger = new Logger(RecognizerRegistryService.name);
  private readonly cache = new Map<string, Recognizer[]>();

  constructor(
    private readonly pii: PiiService,
    private readonly overrides: RecognizerOverridesRepository,
    private readonly customRepository: CustomRecognizersRepository,
    private readonly audit: AuditService,
    private readonly tenant: TenantService = new TenantService(),
    private readonly settings?: SettingsRepository,
  ) {}

  onModuleInit(): void {
    this.refresh();
  }

  /** The global (built-in + YAML) recognizers with their effective settings. */
  list(): RecognizerView[] {
    const overrides = this.overrideMap();
    return this.pii.baseRecognizers.map((base) =>
      this.toView(base, overrides.get(base.name)),
    );
  }

  update(
    name: string,
    dto: UpdateRecognizerOverrideDto,
    actor: string,
  ): RecognizerView {
    const base = this.pii.baseRecognizers.find(
      (recognizer) => recognizer.name === name,
    );
    if (!base) throw new NotFoundException(`Recognizer '${name}' not found.`);
    if (dto.patterns) validatePatterns(dto.patterns);

    const record = this.overrides.upsert(name, dto);
    this.refresh();
    this.audit.record(
      'RECOGNIZER_OVERRIDE_UPDATED',
      name,
      base.supportedEntity,
      {
        enabled: record.enabled,
        patterns: record.patterns?.length ?? null,
        context: record.context,
        contextScore: record.contextScore,
      },
      actor,
    );
    return this.toView(base, record);
  }

  reset(name: string, actor: string): void {
    const base = this.pii.baseRecognizers.find(
      (recognizer) => recognizer.name === name,
    );
    if (!this.overrides.delete(name)) {
      throw new NotFoundException(`Recognizer '${name}' has no override.`);
    }
    this.refresh();
    this.audit.record(
      'RECOGNIZER_OVERRIDE_RESET',
      name,
      base?.supportedEntity ?? '',
      '',
      actor,
    );
  }

  /** Effective recognizers for the current tenant (cached per project). */
  recognizersForCurrentProject(): Recognizer[] {
    const projectId = this.tenant.projectId;
    const cached = this.cache.get(projectId);
    if (cached) return cached;
    const effective = this.buildEffective();
    this.cache.set(projectId, effective);
    return effective;
  }

  /** Entity types the current tenant can produce. */
  supportedEntitiesForCurrentProject(): string[] {
    const types = new Set<string>([
      'ADDRESS',
      'PERSON',
      'LOCATION',
      'ORGANIZATION',
    ]);
    for (const recognizer of this.recognizersForCurrentProject()) {
      for (const type of recognizer.supportedEntities ?? [
        recognizer.supportedEntity,
      ]) {
        types.add(type);
      }
    }
    return [...types].sort();
  }

  /** Invalidate the current tenant cache and sync the shared engine (tests). */
  refresh(): void {
    const projectId = this.tenant.projectId;
    this.cache.delete(projectId);
    this.pii.applyRecognizers(this.recognizersForCurrentProject());
  }

  private buildEffective(): Recognizer[] {
    const overrides = this.overrideMap();
    const effective: Recognizer[] = [];

    for (const base of this.pii.baseRecognizers) {
      const override = overrides.get(base.name);
      if (override && !override.enabled) continue;
      effective.push(applyOverride(base, override));
    }

    for (const record of this.customRepository.findEnabled()) {
      try {
        const config: CustomRecognizerConfig = {
          name: record.name,
          supported_entity: record.entityType,
          patterns: record.patterns.map((pattern) => ({
            name: pattern.name,
            regex: pattern.regex,
            score: pattern.score,
          })),
          context: record.context,
          context_score: record.contextScore,
        };
        effective.push(buildCustomRecognizer(config));
      } catch (cause) {
        this.logger.warn(
          `Skipping custom recognizer '${record.name}' (${record.entityType}): ${String(cause)}`,
        );
      }
    }

    const pack = this.currentPack();
    return effective.filter((recognizer) =>
      entityAllowedInPack(recognizer.supportedEntity, pack),
    );
  }

  private currentPack(): RegionPackId {
    const raw = this.settings?.get('platform.settings') ?? null;
    return parsePlatformSettings(raw).regionPack as RegionPackId;
  }

  private overrideMap(): Map<string, RecognizerOverrideRecord> {
    return new Map(
      this.overrides.findAll().map((record) => [record.recognizerName, record]),
    );
  }

  private toView(
    base: Recognizer,
    override?: RecognizerOverrideRecord,
  ): RecognizerView {
    const patternBase = base instanceof PatternRecognizer ? base : null;
    let patterns: RecognizerView['patterns'] = [];
    if (override?.patterns) {
      patterns = override.patterns.map((pattern, index) => ({
        name: pattern.name ?? `pattern_${index}`,
        regex: pattern.regex,
        score: pattern.score ?? 0.5,
      }));
    } else if (patternBase) {
      patterns = patternBase.patterns.map((pattern) => ({
        name: pattern.name,
        regex: pattern.regex.source,
        score: pattern.score,
      }));
    }
    return {
      key: base.name,
      name: base.name,
      entityType: base.supportedEntity,
      source: 'default',
      enabled: override?.enabled ?? true,
      overridden: override !== undefined,
      context: override?.context ?? base.context,
      contextScore: override?.contextScore ?? patternBase?.contextScore ?? 0.85,
      patterns,
    };
  }
}

function applyOverride(
  base: Recognizer,
  override?: RecognizerOverrideRecord,
): Recognizer {
  if (!override || !(base instanceof PatternRecognizer)) return base;
  const patterns: PatternDefinition[] = override.patterns
    ? override.patterns.map((pattern, index) => ({
        name: pattern.name ?? `pattern_${index}`,
        regex: new RegExp(pattern.regex, 'ims'),
        score: pattern.score ?? 0.5,
      }))
    : base.patterns;
  return new PatternRecognizer(
    base.name,
    base.supportedEntity,
    patterns,
    override.context ?? base.context,
    { contextScore: override.contextScore ?? base.contextScore },
  );
}

function validatePatterns(patterns: CustomPatternDto[]): void {
  for (const pattern of patterns) {
    try {
      new RegExp(pattern.regex);
    } catch (cause) {
      throw new BadRequestException(
        `Invalid regular expression '${pattern.regex}': ${(cause as Error).message}`,
      );
    }
  }
}
