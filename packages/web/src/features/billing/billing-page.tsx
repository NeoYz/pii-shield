import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Check,
  CreditCard,
  Gauge,
  Pencil,
  RefreshCw,
  Wallet,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Modal,
  PageHeader,
  Spinner,
} from '../../components/ui';
import { Button as ShadButton } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/ui/table';
import { useToast } from '../../components/custom/toast';
import { useApi } from '../../hooks/use-api';
import { api, errorMessage } from '../../lib/api';
import { formatCurrency } from '../../lib/format';
import {
  BillingOverview,
  BillingPlan,
  MeResponse,
  UsageEvent,
} from '../../lib/types';

const tokenFormat = new Intl.NumberFormat('en-US');

function compactTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(value);
}

export default function BillingPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const overviewApi = useApi<BillingOverview>('/billing');
  const eventsApi = useApi<UsageEvent[]>('/billing/usage?limit=50');
  const meApi = useApi<MeResponse>('/me');
  const isPlatformAdmin = meApi.data?.isPlatformAdmin ?? false;

  const [saving, setSaving] = useState<string | null>(null);
  const [limit, setLimit] = useState('');
  const [savingLimit, setSavingLimit] = useState(false);
  const [editingPlan, setEditingPlan] = useState<BillingPlan | null>(null);
  const [pricingForm, setPricingForm] = useState({
    pricePerMillionTokens: '',
    includedTokens: '',
  });
  const [savingPricing, setSavingPricing] = useState(false);
  const data = overviewApi.data;
  const usage = data?.usage;

  useEffect(() => {
    if (data) setLimit(String(data.subscription.monthlyLimitTokens ?? 0));
  }, [data]);

  const saveLimit = async () => {
    setSavingLimit(true);
    try {
      await api('/billing/subscription', {
        method: 'POST',
        body: { monthlyLimitTokens: Number(limit) || 0 },
      });
      toast(t('Limit updated'), 'success');
      overviewApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setSavingLimit(false);
    }
  };

  const selectPlan = async (planId: string) => {
    setSaving(planId);
    try {
      await api('/billing/subscription', { method: 'POST', body: { planId } });
      toast(t('Plan updated'), 'success');
      overviewApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setSaving(null);
    }
  };

  const openPricing = (plan: BillingPlan) => {
    setEditingPlan(plan);
    setPricingForm({
      pricePerMillionTokens: String(plan.pricePerMillionTokens),
      includedTokens: String(plan.includedTokens),
    });
  };

  const savePricing = async () => {
    if (!editingPlan) return;
    setSavingPricing(true);
    try {
      await api(`/billing/plans/${editingPlan.id}`, {
        method: 'POST',
        body: {
          pricePerMillionTokens: Number(pricingForm.pricePerMillionTokens),
          includedTokens: Number(pricingForm.includedTokens),
        },
      });
      toast(t('Pricing updated'), 'success');
      setEditingPlan(null);
      overviewApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setSavingPricing(false);
    }
  };

  const quotaPercent =
    usage && usage.includedTokens > 0
      ? Math.min(100, (usage.totalTokens / usage.includedTokens) * 100)
      : 0;

  const stats = [
    {
      label: t('Current plan'),
      value: data ? t(data.plan.name) : '…',
      icon: CreditCard,
    },
    {
      label: t('Tokens this month'),
      value: usage ? compactTokens(usage.totalTokens) : '…',
      icon: Gauge,
    },
    {
      label: t('Estimated cost'),
      value:
        usage && data
          ? formatCurrency(usage.estimatedCostUsd, data.currency)
          : '…',
      icon: Wallet,
    },
    {
      label: t('Included remaining'),
      value: usage ? compactTokens(usage.includedRemaining) : '…',
      icon: Check,
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t('Billing')}
        subtitle={t('Usage-based billing, metered in tokens.')}
        actions={
          <Button
            icon={<RefreshCw className="size-4" />}
            onClick={overviewApi.reload}
          >
            {t('Refresh')}
          </Button>
        }
      />

      {overviewApi.error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-3 text-sm text-danger-11">
          {overviewApi.error}
        </div>
      )}
      {overviewApi.loading && !data && <Spinner />}

      {data && usage && (
        <>
          <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
            {stats.map(({ label, value, icon: Icon }) => (
              <div
                key={label}
                className="relative flex flex-col gap-0.5 overflow-hidden rounded-xl border border-border bg-card p-5 shadow-xs"
              >
                <span className="absolute right-4 top-4 grid size-9 place-items-center rounded-lg bg-accent-3 text-accent-11">
                  <Icon className="size-5" />
                </span>
                <span className="text-2xl font-bold tracking-tight">
                  {value}
                </span>
                <span className="text-xs text-muted-foreground">{label}</span>
              </div>
            ))}
          </div>

          <Card
            title={t('Included quota')}
            subtitle={t('{{used}} of {{total}} tokens used this period.', {
              used: tokenFormat.format(usage.totalTokens),
              total: tokenFormat.format(usage.includedTokens),
            })}
          >
            <div className="flex flex-col gap-2">
              <div className="h-2 overflow-hidden rounded-full bg-gray-4">
                <span
                  className="block h-full rounded-full bg-gradient-to-r from-accent-9 to-violet-500 transition-[width] duration-300"
                  style={{ width: `${quotaPercent}%` }}
                />
              </div>
              <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                <span>{quotaPercent.toFixed(0)}%</span>
                <span>
                  {t('Billable tokens')}:{' '}
                  {tokenFormat.format(usage.billableTokens)} · {t('Events')}:{' '}
                  {usage.eventCount}
                </span>
              </div>
            </div>
          </Card>

          <Card
            title={t('Plans')}
            subtitle={t('Pick the plan that fits your token volume.')}
          >
            <div className="grid gap-3 md:grid-cols-3">
              {data.plans.map((plan) => {
                const current = plan.id === data.plan.id;
                return (
                  <div
                    key={plan.id}
                    className={`flex flex-col gap-3 rounded-xl border p-4 ${
                      plan.highlight
                        ? 'border-accent-8 bg-accent-2'
                        : 'border-border bg-gray-1'
                    } ${current ? 'ring-2 ring-accent-9/40' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <strong className="text-sm font-semibold">
                        {t(plan.name)}
                      </strong>
                      <div className="flex items-center gap-1">
                        {current && <Badge tone="info">{t('Current')}</Badge>}
                        {isPlatformAdmin && (
                          <Button
                            variant="ghost"
                            className="size-7 p-0"
                            aria-label={t('Edit pricing')}
                            title={t('Edit pricing')}
                            onClick={() => openPricing(plan)}
                          >
                            <Pencil className="size-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {t(plan.description)}
                    </p>
                    <div className="flex items-baseline gap-1">
                      <span className="text-2xl font-bold">
                        ${plan.pricePerMillionTokens}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {t('per 1M tokens')}
                      </span>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {t('{{tokens}} included', {
                        tokens: compactTokens(plan.includedTokens),
                      })}
                    </div>
                    <ShadButton
                      className="mt-auto w-full"
                      variant={
                        current
                          ? 'secondary'
                          : plan.highlight
                            ? 'default'
                            : 'outline'
                      }
                      disabled={current || !isPlatformAdmin || saving !== null}
                      onClick={() => selectPlan(plan.id)}
                    >
                      {saving === plan.id ? (
                        <RefreshCw className="size-4 animate-spin" />
                      ) : current ? (
                        t('Current plan')
                      ) : (
                        t('Select plan')
                      )}
                    </ShadButton>
                  </div>
                );
              })}
            </div>
            {!isPlatformAdmin && (
              <p className="mt-3 text-xs text-muted-foreground">
                {t('Only a platform admin can change the plan.')}
              </p>
            )}
          </Card>

          <Card
            title={t('Monthly token limit')}
            subtitle={t('Hard cap for this project. 0 means unlimited.')}
            actions={
              <Button
                variant="primary"
                loading={savingLimit}
                onClick={saveLimit}
              >
                {t('Save limit')}
              </Button>
            }
          >
            <div className="flex flex-wrap items-end gap-3">
              <Field
                label={t('Limit (tokens)')}
                hint={t('Requests are rejected with 402 once reached.')}
              >
                <Input
                  type="number"
                  min={0}
                  value={limit}
                  onChange={(event) => setLimit(event.target.value)}
                  disabled={!isPlatformAdmin}
                />
              </Field>
              <span className="text-xs text-muted-foreground">
                {t('Used this month')}: {tokenFormat.format(usage.totalTokens)}
              </span>
            </div>
          </Card>

          <div className="grid items-start gap-5 lg:grid-cols-2">
            <Breakdown title={t('Usage by endpoint')} rows={usage.byEndpoint} />
            <Breakdown title={t('Usage by application')} rows={usage.byApp} />
          </div>

          <Card title={t('Recent usage')} padded={false}>
            {eventsApi.data && eventsApi.data.length === 0 && (
              <EmptyState
                icon={<Gauge className="size-5" />}
                title={t('No usage yet')}
                description={t(
                  'Usage appears here as soon as the API processes text.',
                )}
              />
            )}
            {eventsApi.data && eventsApi.data.length > 0 && (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>{t('Time')}</TableHead>
                    <TableHead>{t('Endpoint')}</TableHead>
                    <TableHead>{t('Application')}</TableHead>
                    <TableHead>{t('Tokens')}</TableHead>
                    <TableHead>{t('Cost')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {eventsApi.data.map((event) => (
                    <TableRow key={event.id}>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                        {new Date(event.createdAt).toLocaleString()}
                      </TableCell>
                      <TableCell>
                        <code className="font-mono text-xs">
                          {event.endpoint}
                        </code>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {event.appId
                          ? `${event.appId.slice(0, 8)}…`
                          : t('global')}
                      </TableCell>
                      <TableCell className="text-sm">
                        {tokenFormat.format(
                          event.inputTokens + event.outputTokens,
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatCurrency(event.costUsd, data?.currency ?? 'USD')}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Card>
        </>
      )}

      <Modal
        open={editingPlan !== null}
        title={t('Edit pricing')}
        onClose={() => setEditingPlan(null)}
        footer={
          <>
            <Button onClick={() => setEditingPlan(null)}>{t('Cancel')}</Button>
            <Button
              variant="primary"
              loading={savingPricing}
              onClick={savePricing}
            >
              {t('Save pricing')}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-2">
            <Badge tone="info">{editingPlan?.id}</Badge>
            <span className="text-xs text-muted-foreground">
              {t(editingPlan?.name ?? '')}
            </span>
          </div>
          <Field
            label={t('Price per 1M tokens')}
            hint={t('USD per one million tokens.')}
          >
            <Input
              type="number"
              min={0}
              step={0.01}
              value={pricingForm.pricePerMillionTokens}
              onChange={(event) =>
                setPricingForm((current) => ({
                  ...current,
                  pricePerMillionTokens: event.target.value,
                }))
              }
            />
          </Field>
          <Field
            label={t('Included tokens')}
            hint={t('Free tokens per month before billing.')}
          >
            <Input
              type="number"
              min={0}
              step={1000}
              value={pricingForm.includedTokens}
              onChange={(event) =>
                setPricingForm((current) => ({
                  ...current,
                  includedTokens: event.target.value,
                }))
              }
            />
          </Field>
        </div>
      </Modal>
    </div>
  );
}

function Breakdown({
  title,
  rows,
}: {
  title: string;
  rows: Array<{ key: string; tokens: number; events: number }>;
}) {
  const { t } = useTranslation();
  return (
    <Card title={title}>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('No usage yet')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((row) => (
            <li
              key={row.key}
              className="flex items-center justify-between gap-3 text-sm"
            >
              <code className="truncate font-mono text-xs text-muted-foreground">
                {row.key}
              </code>
              <span className="shrink-0 text-xs">
                {compactTokens(row.tokens)} · {row.events} {t('events')}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
