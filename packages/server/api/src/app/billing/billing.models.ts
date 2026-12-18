export interface BillingPlan {
  id: string;
  name: string;
  description: string;
  includedTokens: number;
  pricePerMillionTokens: number;
  highlight?: boolean;
}

export interface BillingSubscription {
  planId: string;
  status: 'active' | 'trialing' | 'cancelled';
  startedAt: string;
  updatedAt: string;
  /** Hard monthly cap in tokens; 0 means unlimited. */
  monthlyLimitTokens: number;
}

export interface UsageEvent {
  id: string;
  appId: string;
  endpoint: string;
  provider: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  createdAt: string;
}

export interface UsageSummary {
  periodStart: string;
  totalTokens: number;
  billableTokens: number;
  estimatedCostUsd: number;
  includedTokens: number;
  includedRemaining: number;
  eventCount: number;
  byEndpoint: Array<{ key: string; tokens: number; events: number }>;
  byApp: Array<{ key: string; tokens: number; events: number }>;
}

export interface BillingOverview {
  plan: BillingPlan;
  plans: BillingPlan[];
  subscription: BillingSubscription;
  usage: UsageSummary;
  currency: string;
}

export const BILLING_PLANS: BillingPlan[] = [
  {
    id: 'free',
    name: 'Free',
    description: 'Self-hosted / evaluation. Includes 100K tokens per month.',
    includedTokens: 100_000,
    pricePerMillionTokens: 0,
  },
  {
    id: 'pro',
    name: 'Pro',
    description: '1M tokens included, then pay per token.',
    includedTokens: 1_000_000,
    pricePerMillionTokens: 5,
    highlight: true,
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    description: '10M tokens included, volume pricing.',
    includedTokens: 10_000_000,
    pricePerMillionTokens: 3,
  },
];

export const DEFAULT_SUBSCRIPTION: BillingSubscription = {
  planId: 'free',
  status: 'active',
  startedAt: new Date(0).toISOString(),
  updatedAt: new Date(0).toISOString(),
  monthlyLimitTokens: 0,
};

/**
 * Cheap multilingual token estimate: ~4 characters per token. It is an
 * approximation (a real model tokenizer is per-model), used for metering.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const chars = Array.from(text).length;
  return Math.max(1, Math.ceil(chars / 4));
}

export function findPlan(planId: string): BillingPlan {
  return BILLING_PLANS.find((plan) => plan.id === planId) ?? BILLING_PLANS[0];
}

export type PlanOverrides = Record<
  string,
  Partial<Pick<BillingPlan, 'includedTokens' | 'pricePerMillionTokens'>>
>;

export function mergePlans(overrides: PlanOverrides): BillingPlan[] {
  return BILLING_PLANS.map((plan) => ({
    ...plan,
    ...(overrides[plan.id] ?? {}),
  }));
}

export function costForTokens(tokens: number, plan: BillingPlan): number {
  const billable = Math.max(0, tokens - plan.includedTokens);
  return Number(
    ((billable / 1_000_000) * plan.pricePerMillionTokens).toFixed(6),
  );
}
