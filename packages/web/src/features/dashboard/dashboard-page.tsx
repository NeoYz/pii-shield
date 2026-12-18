import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  AppWindow,
  ArrowRight,
  Database,
  Fingerprint,
  FlaskConical,
  ScrollText,
  Tags,
} from 'lucide-react';
import {
  Card,
  EmptyState,
  PageHeader,
  Spinner,
  Badge,
} from '../../components/ui';
import { useApi } from '../../hooks/use-api';
import { StatsResponse } from '../../lib/types';

const STAT_CARDS = [
  { key: 'apps', label: 'Registered applications', icon: AppWindow },
  { key: 'sessions', label: 'Active sessions', icon: Database },
  {
    key: 'supportedEntities',
    label: 'Supported entity types',
    icon: Fingerprint,
  },
  { key: 'strategiesConfigured', label: 'Configured strategies', icon: Tags },
] as const;

const QUICK_ACTIONS = [
  {
    to: '/apps',
    icon: AppWindow,
    title: 'Manage applications',
    description: 'Register apps, set strategies and allow-lists.',
  },
  {
    to: '/playground',
    icon: FlaskConical,
    title: 'Test anonymization',
    description: 'Run text through detection and restore it.',
  },
  {
    to: '/audit',
    icon: ScrollText,
    title: 'Review the audit log',
    description: 'See who changed what and when.',
  },
];

export default function Dashboard() {
  const { t } = useTranslation();
  const { data, loading, error } = useApi<StatsResponse>('/stats');

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t('Dashboard')}
        subtitle={t('Overview of your deployment.')}
        actions={
          <Link
            className="inline-flex h-9 items-center gap-2 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm transition-colors hover:bg-primary/90"
            to="/playground"
          >
            <FlaskConical className="size-4" /> {t('Open playground')}
          </Link>
        }
      />

      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-3 text-sm text-danger-11">
          {error}
        </div>
      )}
      {loading && !data && <Spinner />}

      {data && (
        <>
          <div className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
            {STAT_CARDS.map(({ key, label, icon: Icon }) => (
              <div
                key={key}
                className="relative flex flex-col gap-0.5 overflow-hidden rounded-xl border border-border bg-card p-5 shadow-lg shadow-black/20"
              >
                <span className="absolute right-4 top-4 grid size-9 place-items-center rounded-lg bg-primary/15 text-primary">
                  <Icon className="size-5" />
                </span>
                <span className="text-3xl font-bold tracking-tight">
                  {data[key]}
                </span>
                <span className="text-xs text-muted-foreground">
                  {t(label)}
                </span>
              </div>
            ))}
          </div>

          <div className="grid items-start gap-5 lg:grid-cols-2">
            <Card
              title={t('Recent activity')}
              subtitle={t('Latest changes to applications and configuration.')}
              actions={
                <Link
                  to="/audit"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                >
                  {t('View all')} <ArrowRight className="size-3.5" />
                </Link>
              }
              padded={false}
            >
              {data.recentAudit.length === 0 ? (
                <EmptyState
                  icon={<Activity className="size-5" />}
                  title={t('No activity yet')}
                  description={t(
                    'Register an application to start using PII Shield.',
                  )}
                />
              ) : (
                <ul className="divide-y divide-border/60 px-5 pb-2">
                  {data.recentAudit.map((entry) => (
                    <li key={entry.id} className="flex gap-3 py-2.5">
                      <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" />
                      <div className="flex min-w-0 flex-col gap-0.5">
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                          <Badge tone="info">
                            {entry.action.replace(/_/g, ' ').toLowerCase()}
                          </Badge>
                          {entry.appName && <span>{entry.appName}</span>}
                        </div>
                        <small className="text-xs text-muted-foreground">
                          {new Date(entry.timestamp).toLocaleString()} ·{' '}
                          {t('by')} {entry.actor || t('system')}
                        </small>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card
              title="Quick actions"
              subtitle="Common tasks in this console."
            >
              <div className="flex flex-col gap-2">
                {QUICK_ACTIONS.map(({ to, icon: Icon, title, description }) => (
                  <Link
                    key={to}
                    to={to}
                    className="group flex items-center gap-3 rounded-lg border border-border bg-gray-2 p-3 text-foreground transition-colors hover:border-primary hover:bg-primary/10 hover:no-underline"
                  >
                    <Icon className="size-4.5 text-primary" />
                    <div className="flex flex-1 flex-col">
                      <strong className="text-sm font-semibold">
                        {t(title)}
                      </strong>
                      <small className="text-xs text-muted-foreground">
                        {description}
                      </small>
                    </div>
                    <ArrowRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                  </Link>
                ))}
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
