import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshCw, ScrollText } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  Spinner,
} from '../../components/ui';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/ui/table';
import { useApi } from '../../hooks/use-api';
import { AuditEntry } from '../../lib/types';

const ACTIONS = [
  'APP_REGISTERED',
  'APP_DELETED',
  'CONFIG_UPDATED',
  'ALLOW_LIST_UPDATED',
  'ENTITY_TYPE_ALLOW_LIST_UPDATED',
  'ENTITY_KEYWORD_ALLOW_LIST_UPDATED',
  'NER_BACKENDS_UPDATED',
  'CUSTOM_RECOGNIZER_CREATED',
  'CUSTOM_RECOGNIZER_UPDATED',
  'CUSTOM_RECOGNIZER_DELETED',
  'RECOGNIZER_OVERRIDE_UPDATED',
  'RECOGNIZER_OVERRIDE_RESET',
  'FINETUNE_JOB_CREATED',
  'FINETUNE_JOB_CANCELLED',
  'FINETUNE_JOB_DELETED',
  'FINETUNE_MODEL_REGISTERED',
  'FINETUNE_MODEL_DELETED',
];

function prettyDetails(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function actionTone(
  action: string,
): 'success' | 'danger' | 'info' | 'warning' | 'default' {
  if (action.includes('REGISTERED')) return 'success';
  if (action.includes('DELETED')) return 'danger';
  if (action.includes('ALLOW_LIST')) return 'warning';
  if (action.includes('CONFIG') || action.includes('OVERRIDE')) return 'info';
  return 'default';
}

export default function AuditLogPage() {
  const { t } = useTranslation();
  const [action, setAction] = useState('');
  const [appId, setAppId] = useState('');
  const [limit, setLimit] = useState(100);

  const path = useMemo(() => {
    const params = new URLSearchParams();
    if (action) params.set('action', action);
    if (appId.trim()) params.set('appId', appId.trim());
    params.set('limit', String(limit));
    return `/audit-log?${params.toString()}`;
  }, [action, appId, limit]);

  const { data, loading, error, reload } = useApi<AuditEntry[]>(path);

  const selectClass =
    'h-9 w-full rounded-lg border border-gray-8 bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-gray-8 focus-visible:ring-[3px] focus-visible:ring-gray-8/50 dark:bg-gray-6/30';

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t('Audit log')}
        subtitle={t(
          'Every change made to applications, strategies and allow-lists.',
        )}
        actions={
          <Button icon={<RefreshCw className="size-4" />} onClick={reload}>
            {t('Refresh')}
          </Button>
        }
      />

      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3.5">
          <select
            className={selectClass}
            value={action}
            onChange={(event) => setAction(event.target.value)}
          >
            <option value="">{t('All actions')}</option>
            {ACTIONS.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
          <input
            className="h-9 min-w-[220px] flex-1 rounded-md border border-input bg-background px-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/30"
            placeholder={t('Filter by app ID…')}
            value={appId}
            onChange={(event) => setAppId(event.target.value)}
          />
          <select
            className={selectClass}
            value={limit}
            onChange={(event) => setLimit(Number(event.target.value))}
          >
            {[50, 100, 250, 500].map((value) => (
              <option key={value} value={value}>
                Last {value}
              </option>
            ))}
          </select>
          <Badge tone="default">
            {data?.length ?? 0} {t('entries')}
          </Badge>
        </div>

        {error && (
          <div className="m-4 rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-3 text-sm text-danger-11">
            {error}
          </div>
        )}
        {loading && !data && <Spinner />}

        {data && data.length === 0 && (
          <EmptyState
            icon={<ScrollText className="size-5" />}
            title="No audit entries"
            description="Changes to applications will appear here."
          />
        )}

        {data && data.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('Time')}</TableHead>
                <TableHead>{t('Action')}</TableHead>
                <TableHead>{t('Application')}</TableHead>
                <TableHead>{t('Actor')}</TableHead>
                <TableHead>{t('Details')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                    {new Date(entry.timestamp).toLocaleString()}
                  </TableCell>
                  <TableCell>
                    <Badge tone={actionTone(entry.action)}>
                      {entry.action.replace(/_/g, ' ').toLowerCase()}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="text-sm">
                      {entry.appName || (
                        <span className="text-muted-foreground">
                          {t('unknown')}
                        </span>
                      )}
                    </div>
                    <code className="font-mono text-xs text-muted-foreground">
                      {entry.appId.slice(0, 8)}…
                    </code>
                  </TableCell>
                  <TableCell className="text-sm">
                    {entry.actor || (
                      <span className="text-muted-foreground">
                        {t('system')}
                      </span>
                    )}
                  </TableCell>
                  <TableCell>
                    {entry.details ? (
                      <details>
                        <summary className="cursor-pointer text-xs font-semibold text-primary">
                          {t('view')}
                        </summary>
                        <pre className="mt-2 max-w-md overflow-x-auto rounded-md border border-border bg-background p-2.5 font-mono text-xs text-muted-foreground">
                          {prettyDetails(entry.details)}
                        </pre>
                      </details>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
