import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { SettingsRepository } from '../settings/settings.repository';
import { AuditService } from '../audit/audit.service';
import { BillingRepository } from './billing.repository';
import {
  BILLING_PLANS,
  BillingOverview,
  BillingPlan,
  BillingSubscription,
  costForTokens,
  DEFAULT_SUBSCRIPTION,
  estimateTokens,
  mergePlans,
  PlanOverrides,
  UsageEvent,
  UsageSummary,
} from './billing.models';
import { UpdatePlanPricingDto } from './billing.dto';
import { TenantService } from '../projects/tenant.service';
import { parsePlatformSettings } from '../platform/platform.models';

const SUBSCRIPTION_KEY = 'billing.subscription';
const PLANS_KEY = 'billing.plans';
const RESERVATION_TTL_SECONDS = 600;

/**
 * A quota hold acquired before doing billable work. `enforced=false` means the
 * project has no hard cap and settlement falls back to plain recording.
 */
export interface QuotaHold {
  id: string;
  projectId: string;
  enforced: boolean;
  estimatedTokens: number;
}

const UNENFORCED_HOLD: QuotaHold = {
  id: '',
  projectId: '',
  enforced: false,
  estimatedTokens: 0,
};

@Injectable()
export class BillingService {
  constructor(
    private readonly repository: BillingRepository,
    private readonly settings: SettingsRepository,
    private readonly audit: AuditService,
    private readonly tenant: TenantService = new TenantService(),
  ) {}

  plans(): BillingPlan[] {
    return mergePlans(this.readOverrides());
  }

  planById(planId: string): BillingPlan {
    const plans = this.plans();
    return plans.find((plan) => plan.id === planId) ?? plans[0];
  }

  get currency(): string {
    return parsePlatformSettings(this.settings.get('platform.settings'))
      .currency;
  }

  overview(): BillingOverview {
    const subscription = this.subscription();
    const plan = this.planById(subscription.planId);
    return {
      plan,
      plans: this.plans(),
      subscription,
      usage: this.summarize(plan),
      currency: this.currency,
    };
  }

  /** Enforce the project's hard monthly token cap (402 when exhausted). */
  assertWithinLimit(): void {
    const subscription = this.subscription();
    if (
      !subscription.monthlyLimitTokens ||
      subscription.monthlyLimitTokens <= 0
    )
      return;
    const usage = this.summarize(this.planById(subscription.planId));
    const reserved = this.repository.reservedTokens(
      this.tenant.projectId,
      Math.floor(Date.now() / 1000),
    );
    if (usage.totalTokens + reserved >= subscription.monthlyLimitTokens) {
      throw this.quotaExceeded();
    }
  }

  /**
   * Atomically reserve tokens for an in-flight request. Concurrent requests
   * serialize on the SQLite write lock, so they cannot all pass the limit
   * check. The hold must be settled or released.
   */
  reserve(input: {
    appId: string;
    endpoint: string;
    text?: string;
    estimatedTokens?: number;
  }): QuotaHold {
    const subscription = this.subscription();
    if (
      !subscription.monthlyLimitTokens ||
      subscription.monthlyLimitTokens <= 0
    ) {
      return UNENFORCED_HOLD;
    }
    const estimatedTokens = Math.max(
      1,
      Math.floor(input.estimatedTokens ?? estimateTokens(input.text ?? '')),
    );
    const reservation = this.repository.reserve({
      projectId: this.tenant.projectId,
      appId: input.appId,
      endpoint: input.endpoint,
      estimatedTokens,
      monthlyLimit: subscription.monthlyLimitTokens,
      periodStart: this.periodStart(),
      ttlSeconds: RESERVATION_TTL_SECONDS,
    });
    if (!reservation) throw this.quotaExceeded();
    return {
      id: reservation.id,
      projectId: reservation.projectId,
      enforced: true,
      estimatedTokens: reservation.estimatedTokens,
    };
  }

  /**
   * Settle a hold with actual usage. Idempotent for enforced holds: replaying
   * a settlement never double-bills.
   */
  settle(
    hold: QuotaHold | undefined,
    input: {
      appId: string;
      endpoint: string;
      text: string;
      outputText?: string;
      provider?: string;
      inputTokens?: number;
      outputTokens?: number;
    },
  ): UsageEvent | null {
    if (!hold?.enforced) {
      return this.record(input);
    }
    const plan = this.planById(this.subscription().planId);
    const inputTokens = input.inputTokens ?? estimateTokens(input.text);
    const outputTokens =
      input.outputTokens ??
      (input.outputText ? estimateTokens(input.outputText) : 0);
    return this.repository.settle(hold.id, {
      projectId: hold.projectId,
      provider: input.provider ?? 'pii-engine',
      inputTokens,
      outputTokens,
      costUsd: costForTokens(inputTokens + outputTokens, plan),
    });
  }

  /** Drop a hold when the request fails before settlement. */
  release(hold: QuotaHold | undefined): void {
    if (!hold?.enforced) return;
    this.repository.release(hold.id, hold.projectId);
  }

  usageEvents(limit = 50): UsageEvent[] {
    return this.repository.findRecent(limit);
  }

  /** Meter one API call. Never throws into the request path. */
  record(input: {
    appId: string;
    endpoint: string;
    text: string;
    outputText?: string;
    provider?: string;
  }): UsageEvent | null {
    try {
      const inputTokens = estimateTokens(input.text);
      const outputTokens = input.outputText
        ? estimateTokens(input.outputText)
        : 0;
      const plan = this.planById(this.subscription().planId);
      return this.repository.insert({
        appId: input.appId,
        endpoint: input.endpoint,
        provider: input.provider ?? 'pii-engine',
        inputTokens,
        outputTokens,
        costUsd: costForTokens(inputTokens + outputTokens, plan),
      });
    } catch {
      return null;
    }
  }

  updatePlanPricing(
    planId: string,
    dto: UpdatePlanPricingDto,
    actor: string,
  ): BillingOverview {
    if (!BILLING_PLANS.some((plan) => plan.id === planId)) {
      throw new BadRequestException(`Unknown plan '${planId}'.`);
    }
    const overrides = this.readOverrides();
    overrides[planId] = {
      ...overrides[planId],
      ...(dto.pricePerMillionTokens !== undefined
        ? { pricePerMillionTokens: dto.pricePerMillionTokens }
        : {}),
      ...(dto.includedTokens !== undefined
        ? { includedTokens: dto.includedTokens }
        : {}),
    };
    this.settings.set(PLANS_KEY, JSON.stringify(overrides));
    this.audit.record(
      'BILLING_PRICING_UPDATED',
      planId,
      planId,
      overrides[planId],
      actor,
    );
    return this.overview();
  }

  updateSubscription(
    planId: string,
    actor: string,
    monthlyLimitTokens?: number,
  ): BillingOverview {
    if (!BILLING_PLANS.some((plan) => plan.id === planId)) {
      throw new BadRequestException(`Unknown plan '${planId}'.`);
    }
    const current = this.subscription();
    const timestamp = new Date().toISOString();
    const next: BillingSubscription = {
      planId,
      status: 'active',
      startedAt: current.planId === planId ? current.startedAt : timestamp,
      updatedAt: timestamp,
      monthlyLimitTokens:
        monthlyLimitTokens !== undefined
          ? Math.max(0, Math.floor(monthlyLimitTokens))
          : current.monthlyLimitTokens,
    };
    this.settings.set(
      SUBSCRIPTION_KEY,
      JSON.stringify(next),
      this.tenant.projectId,
    );
    this.audit.record(
      'BILLING_PLAN_UPDATED',
      'billing',
      planId,
      { planId },
      actor,
    );
    return this.overview();
  }

  private readOverrides(): PlanOverrides {
    const raw = this.settings.get(PLANS_KEY);
    if (!raw) return {};
    try {
      return JSON.parse(raw) as PlanOverrides;
    } catch {
      return {};
    }
  }

  subscription(): BillingSubscription {
    const raw =
      this.settings.get(SUBSCRIPTION_KEY, this.tenant.projectId) ??
      this.settings.get(SUBSCRIPTION_KEY);
    if (!raw) return { ...DEFAULT_SUBSCRIPTION };
    try {
      return {
        ...DEFAULT_SUBSCRIPTION,
        ...(JSON.parse(raw) as Partial<BillingSubscription>),
      };
    } catch {
      return { ...DEFAULT_SUBSCRIPTION };
    }
  }

  private quotaExceeded(): HttpException {
    return new HttpException(
      {
        message: 'Monthly token limit reached for this project.',
        error: 'Payment Required',
        statusCode: 402,
      },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }

  private periodStart(): string {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  }

  private summarize(plan: BillingPlan): UsageSummary {
    const periodStart = this.periodStart();
    const events = this.repository.findSince(periodStart);
    const totalTokens = events.reduce(
      (sum, event) => sum + event.inputTokens + event.outputTokens,
      0,
    );

    return {
      periodStart,
      totalTokens,
      billableTokens: Math.max(0, totalTokens - plan.includedTokens),
      estimatedCostUsd: costForTokens(totalTokens, plan),
      includedTokens: plan.includedTokens,
      includedRemaining: Math.max(0, plan.includedTokens - totalTokens),
      eventCount: events.length,
      byEndpoint: groupBy(events, (event) => event.endpoint),
      byApp: groupBy(events, (event) => event.appId || 'global'),
    };
  }
}

function groupBy(
  events: UsageEvent[],
  keyOf: (event: UsageEvent) => string,
): Array<{ key: string; tokens: number; events: number }> {
  const groups = new Map<
    string,
    { key: string; tokens: number; events: number }
  >();
  for (const event of events) {
    const key = keyOf(event);
    const group = groups.get(key) ?? { key, tokens: 0, events: 0 };
    group.tokens += event.inputTokens + event.outputTokens;
    group.events += 1;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.tokens - a.tokens);
}
