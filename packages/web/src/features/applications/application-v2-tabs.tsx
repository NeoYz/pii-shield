import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  RotateCw,
  ShieldCheck,
  Terminal,
  Trash2,
  TriangleAlert,
  XCircle,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CopyButton,
  EmptyState,
  Field,
  Modal,
  Spinner,
} from '../../components/ui';
import { Input } from '../../components/ui/input';
import { Textarea } from '../../components/ui/textarea';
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
import { api, errorMessage, getSettings } from '../../lib/api';
import { cn } from '../../lib/utils';
import {
  AnonymizeResponse,
  AppConfigVersion,
  AppMetrics,
  AppRecord,
  AuditEntry,
  DetectedEntity,
  EffectiveAppConfig,
  EffectivePolicyResponse,
  PolicySimulation,
} from '../../lib/types';

interface ApiKeyRecord {
  id: string;
  name: string;
  prefix: string;
  role: string;
  appId: string | null;
  expiresAt: number | null;
  scopes: string[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

const SELECT_CLASS =
  'h-9 w-full rounded-lg border border-gray-8 bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-gray-8 focus-visible:ring-[3px] focus-visible:ring-gray-8/50 dark:bg-gray-6/30';

const STATUS_TONE: Record<
  string,
  'success' | 'warning' | 'danger' | 'default'
> = {
  active: 'success',
  draft: 'warning',
  disabled: 'danger',
  archived: 'default',
};

export function ApplicationOverviewTab({
  app,
  onChanged,
}: {
  app: AppRecord;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const effective = useApi<EffectiveAppConfig>(
    `/apps/${app.appId}/effective-config`,
  );
  const metrics = useApi<AppMetrics>(`/apps/${app.appId}/metrics`);
  const audit = useApi<AuditEntry[]>(`/apps/${app.appId}/audit?limit=5`);
  const credentials = useApi<ApiKeyRecord[]>(`/apps/${app.appId}/api-keys`);
  const baseUrl = `${getSettings().baseUrl.replace(/\/$/, '')}/v1`;

  const health = [
    {
      label: t('Lifecycle'),
      state: app.status === 'active' ? 'ready' : app.status,
      ok: app.status === 'active',
    },
    {
      label: t('Detector readiness'),
      state: effective.data?.detectorReadiness ?? 'unverified',
      ok: effective.data?.detectorReadiness === 'ready',
    },
    {
      label: t('Credentials'),
      state: credentials.error
        ? 'unavailable'
        : (credentials.data ?? []).some((key) => !key.revokedAt)
          ? 'configured'
          : 'none',
      ok: (credentials.data ?? []).some((key) => !key.revokedAt),
    },
    {
      label: t('Privacy policy'),
      state: app.status === 'active' ? 'inherited' : 'not enforced',
      ok: true,
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          label={t('Requests (7d)')}
          value={metrics.data ? metrics.data.usageEvents : null}
          hint={t('From usage_events')}
        />
        <MetricCard
          label={t('Tokens (7d)')}
          value={
            metrics.data
              ? metrics.data.inputTokens + metrics.data.outputTokens
              : null
          }
          hint={t('Input + output')}
        />
        <MetricCard
          label={t('Configuration version')}
          value={app.configVersion}
          hint={t('Published snapshot')}
        />
        <MetricCard
          label={t('Active policy')}
          value={null}
          hint={t('Open the Privacy Policy tab')}
        />
      </div>

      <Card
        title={t('Configuration health')}
        subtitle={t(
          'Configured is not the same as verified: a backend counts as ready only when the model is loaded and inference succeeded.',
        )}
      >
        <ul className="flex flex-col gap-2">
          {health.map((item) => (
            <li
              key={item.label}
              className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2"
            >
              <span className="text-sm">{item.label}</span>
              <Badge tone={item.ok ? 'success' : 'warning'}>{item.state}</Badge>
            </li>
          ))}
        </ul>
        {effective.error && (
          <p className="mt-3 text-sm text-danger-11">{effective.error}</p>
        )}
      </Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title={t('Effective configuration')}>
          {effective.loading && <Spinner />}
          {effective.data && (
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <dt className="text-muted-foreground">{t('Environment')}</dt>
              <dd>{effective.data.environment}</dd>
              <dt className="text-muted-foreground">{t('Detectors')}</dt>
              <dd>
                {effective.data.detectors.length
                  ? effective.data.detectors
                      .map((detector) => `${detector.id}:${detector.state}`)
                      .join(', ')
                  : t('none')}
              </dd>
              <dt className="text-muted-foreground">{t('Allowed models')}</dt>
              <dd>
                {effective.data.models.allowedModels.length
                  ? effective.data.models.allowedModels.join(', ')
                  : t('all deployment models')}
              </dd>
              <dt className="text-muted-foreground">{t('Restoration')}</dt>
              <dd>
                {effective.data.settings.restoreEnabled
                  ? t('enabled')
                  : t('disabled')}
              </dd>
            </dl>
          )}
        </Card>

        <Card
          title={t('Recent activity')}
          actions={
            <Button
              variant="ghost"
              className="size-8 p-0"
              onClick={() => {
                audit.reload();
                onChanged();
              }}
              aria-label={t('Refresh')}
            >
              <RefreshCw className="size-4" />
            </Button>
          }
        >
          {audit.loading && <Spinner />}
          {audit.data && audit.data.length === 0 && (
            <p className="text-sm text-muted-foreground">
              {t('No activity yet')}
            </p>
          )}
          <ul className="flex flex-col gap-2 text-sm">
            {(audit.data ?? []).map((entry) => (
              <li key={entry.id} className="flex justify-between gap-3">
                <span className="font-mono text-xs text-muted-foreground">
                  {entry.action}
                </span>
                <span className="text-right text-xs text-muted-foreground">
                  {entry.actor} · {new Date(entry.timestamp).toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card
        title={t('Integration')}
        subtitle={t('OpenAI-compatible endpoint for this application.')}
      >
        <div className="flex flex-col gap-2 text-sm">
          <div className="flex items-center gap-2">
            <code className="rounded bg-accent px-2 py-1 font-mono text-xs">
              {baseUrl}
            </code>
            <CopyButton value={baseUrl} label={t('Copy base URL')} />
          </div>
          <p className="text-muted-foreground">
            {t(
              'Send the credential as Authorization: Bearer <key> and X-App-Id: {{appId}}.',
              { appId: app.appId },
            )}
          </p>
          <Link
            to="/settings"
            className="inline-flex w-fit items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <BookOpen className="size-3.5" /> {t('API documentation')}
          </Link>
        </div>
      </Card>
    </div>
  );
}

function MetricCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: number | null;
  hint: string;
}) {
  return (
    <Card>
      <div className="flex flex-col gap-1">
        <span className="text-xs uppercase tracking-wide text-muted-foreground">
          {label}
        </span>
        <span className="text-2xl font-semibold">
          {value === null ? '—' : value.toLocaleString()}
        </span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </div>
    </Card>
  );
}

export function ApplicationGatewayTab({
  app,
  onChanged,
}: {
  app: AppRecord;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const models = useApi<{ data: Array<{ id: string }> }>('/v1/models');
  const [busy, setBusy] = useState(false);
  const [allowed, setAllowed] = useState(app.settings.allowedModels);
  const [defaultModel, setDefaultModel] = useState(
    app.settings.defaultModel ?? '',
  );
  const [streaming, setStreaming] = useState(app.settings.streamingEnabled);
  const [structured, setStructured] = useState(app.settings.structuredOutputs);
  const [toolCalling, setToolCalling] = useState(app.settings.toolCalling);
  const [restore, setRestore] = useState(app.settings.restoreEnabled);
  const [maxTokens, setMaxTokens] = useState(
    String(app.settings.maxOutputTokens ?? ''),
  );
  const [timeout, setTimeoutMs] = useState(
    String(app.settings.requestTimeoutMs ?? ''),
  );
  const [languages, setLanguages] = useState(app.settings.languages.join(', '));

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api(`/apps/${app.appId}/settings`, {
        method: 'PATCH',
        body: {
          allowedModels: allowed,
          defaultModel: defaultModel || undefined,
          streamingEnabled: streaming,
          structuredOutputs: structured,
          toolCalling,
          restoreEnabled: restore,
          maxOutputTokens: maxTokens ? Number(maxTokens) : undefined,
          requestTimeoutMs: timeout ? Number(timeout) : undefined,
          languages: languages
            .split(',')
            .map((entry) => entry.trim())
            .filter(Boolean),
        },
      });
      toast(t('Gateway settings saved'), 'success');
      onChanged();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggleModel = (id: string) => {
    setAllowed((current) =>
      current.includes(id)
        ? current.filter((entry) => entry !== id)
        : [...current, id],
    );
  };

  return (
    <Card
      title={t('AI gateway configuration')}
      subtitle={t(
        'Provider credentials stay in deployment configuration; an application only references models.',
      )}
    >
      <form className="flex flex-col gap-5" onSubmit={save}>
        <Field
          label={t('Allowed models')}
          hint={t('Empty means every model advertised by the deployment.')}
        >
          {models.loading && <Spinner />}
          {models.error && (
            <p className="text-sm text-danger-11">{models.error}</p>
          )}
          <div className="flex flex-wrap gap-2">
            {(models.data?.data ?? []).map((model) => (
              <button
                key={model.id}
                type="button"
                onClick={() => toggleModel(model.id)}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                  allowed.includes(model.id)
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-border text-muted-foreground hover:text-foreground',
                )}
              >
                {model.id}
              </button>
            ))}
            {(models.data?.data ?? []).length === 0 && !models.loading && (
              <span className="text-sm text-muted-foreground">
                {t('No models advertised')}
              </span>
            )}
          </div>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('Default model')}>
            <select
              className={SELECT_CLASS}
              value={defaultModel}
              onChange={(event) => setDefaultModel(event.target.value)}
            >
              <option value="">{t('Provider default')}</option>
              {allowed.map((id) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('Max output tokens')}>
            <Input
              type="number"
              min={1}
              value={maxTokens}
              onChange={(event) => setMaxTokens(event.target.value)}
            />
          </Field>
          <Field label={t('Request timeout (ms)')}>
            <Input
              type="number"
              min={100}
              value={timeout}
              onChange={(event) => setTimeoutMs(event.target.value)}
            />
          </Field>
          <Field
            label={t('Expected languages')}
            hint={t('BCP-47 tags, comma separated (en, fa, ar).')}
          >
            <Input
              value={languages}
              onChange={(event) => setLanguages(event.target.value)}
            />
          </Field>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {[
            [t('Streaming'), streaming, setStreaming],
            [t('Structured outputs'), structured, setStructured],
            [t('Tool calling'), toolCalling, setToolCalling],
            [t('Restoration'), restore, setRestore],
          ].map(([label, value, setter]) => (
            <label
              key={String(label)}
              className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm"
            >
              <input
                type="checkbox"
                checked={Boolean(value)}
                onChange={(event) =>
                  (setter as (value: boolean) => void)(event.target.checked)
                }
              />
              {String(label)}
            </label>
          ))}
        </div>
        <div className="flex justify-end">
          <Button type="submit" variant="primary" loading={busy}>
            {t('Save gateway settings')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

export function ApplicationPolicyTab({ app }: { app: AppRecord }) {
  const { t } = useTranslation();
  const effective = useApi<EffectivePolicyResponse>(
    `/policies/effective/${app.appId}`,
  );
  return (
    <div className="flex flex-col gap-5">
      <Card
        title={t('Effective privacy policy')}
        subtitle={t(
          'Platform and project layers are merged with the application layer; a lower layer can only narrow.',
        )}
        actions={
          <Link
            to={`/policies?scope=application&appId=${app.appId}`}
            className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          >
            <ShieldCheck className="size-3.5" /> {t('Open policy editor')}
          </Link>
        }
      >
        {effective.loading && <Spinner />}
        {effective.error && (
          <p className="text-sm text-danger-11">{effective.error}</p>
        )}
        {effective.data && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-2">
              {effective.data.layers.map((layer) => (
                <Badge key={`${layer.scope}:${layer.scopeId}`} tone="info">
                  {layer.scope} · v{layer.version ?? 'none'}
                </Badge>
              ))}
            </div>
            <pre className="max-h-80 overflow-auto rounded-lg border border-border bg-accent/40 p-3 text-xs">
              {JSON.stringify(effective.data.effective, null, 2)}
            </pre>
            {effective.data.lockedFields.length > 0 && (
              <p className="text-xs text-muted-foreground">
                {t('Locked by a parent policy')}:{' '}
                {effective.data.lockedFields.join(', ')}
              </p>
            )}
            {effective.data.conflicts.length > 0 && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs">
                {t('Policy conflicts')}:{' '}
                {effective.data.conflicts
                  .map((entry) => entry.field)
                  .join(', ')}
              </div>
            )}
          </div>
        )}
      </Card>

      <DraftConfigurationEditor app={app} onChanged={effective.reload} />

      <Card
        title={t('Application configuration versions')}
        subtitle={t(
          'Published snapshots are immutable; rollback revalidates parent restrictions.',
        )}
      >
        <ConfigVersions appId={app.appId} onRolledBack={effective.reload} />
      </Card>
    </div>
  );
}

interface DraftState {
  activeVersion: number;
  active: Record<string, unknown>;
  draft: Record<string, unknown> | null;
  draftVersion: number | null;
  updatedAt: string | null;
  diff: Array<{ path: string; before: unknown; after: unknown }>;
}

function DraftConfigurationEditor({
  app,
  onChanged,
}: {
  app: AppRecord;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const draftApi = useApi<DraftState>(`/apps/${app.appId}/config-draft`);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!draftApi.data) return;
    setText(
      JSON.stringify(draftApi.data.draft ?? draftApi.data.active, null, 2),
    );
  }, [draftApi.data]);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const config = JSON.parse(text) as Record<string, unknown>;
      await api(`/apps/${app.appId}/config-draft`, {
        method: 'PUT',
        body: { config },
      });
      toast(t('Draft saved'), 'success');
      draftApi.reload();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const publish = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/apps/${app.appId}/config-draft/publish`, {
        method: 'POST',
        body: { expectedVersion: app.configVersion },
      });
      toast(t('Draft published'), 'success');
      draftApi.reload();
      onChanged();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const discard = async () => {
    setBusy(true);
    try {
      await api(`/apps/${app.appId}/config-draft`, { method: 'DELETE' });
      toast(t('Draft discarded'), 'success');
      draftApi.reload();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title={t('Draft configuration')}
      subtitle={t(
        'Drafts never affect live traffic. Publishing is validated and versioned.',
      )}
    >
      {draftApi.loading && <Spinner />}
      {draftApi.error && (
        <p className="text-sm text-danger-11">{draftApi.error}</p>
      )}
      {draftApi.data && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Badge tone="info">active v{draftApi.data.activeVersion}</Badge>
            {draftApi.data.draftVersion !== null ? (
              <Badge tone="warning">draft v{draftApi.data.draftVersion}</Badge>
            ) : (
              <Badge tone="default">{t('no draft')}</Badge>
            )}
            {draftApi.data.updatedAt && (
              <span>{new Date(draftApi.data.updatedAt).toLocaleString()}</span>
            )}
          </div>
          <Textarea
            rows={12}
            value={text}
            onChange={(event) => setText(event.target.value)}
            spellCheck={false}
            className="font-mono text-xs"
          />
          {error && <p className="text-sm text-danger-11">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <Button loading={busy} onClick={save}>
              {t('Save draft')}
            </Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={!draftApi.data.draft}
              onClick={publish}
            >
              {t('Publish draft')}
            </Button>
            <Button
              variant="ghost"
              loading={busy}
              disabled={!draftApi.data.draft}
              onClick={discard}
            >
              {t('Discard draft')}
            </Button>
          </div>
          {draftApi.data.diff.length > 0 && (
            <div className="rounded-lg border border-border p-3">
              <strong className="text-xs">{t('Configuration diff')}</strong>
              <ul className="mt-2 flex flex-col gap-1 text-xs text-muted-foreground">
                {draftApi.data.diff.slice(0, 30).map((change) => (
                  <li key={change.path} className="font-mono">
                    {change.path}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function ConfigVersions({
  appId,
  onRolledBack,
}: {
  appId: string;
  onRolledBack: () => void;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const versions = useApi<AppConfigVersion[]>(`/apps/${appId}/config-versions`);
  const [busy, setBusy] = useState<number | null>(null);
  const rollback = async (version: number) => {
    setBusy(version);
    try {
      await api(`/apps/${appId}/rollback/${version}`, { method: 'POST' });
      toast(t('Configuration rolled back'), 'success');
      versions.reload();
      onRolledBack();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setBusy(null);
    }
  };
  if (versions.loading) return <Spinner />;
  if (versions.error)
    return <p className="text-sm text-danger-11">{versions.error}</p>;
  if (!versions.data?.length) {
    return (
      <EmptyState
        icon={<ClipboardList className="size-5" />}
        title={t('No published versions yet')}
        description={t(
          'Publish a configuration from the detection or gateway tabs to create one.',
        )}
      />
    );
  }
  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead>{t('Version')}</TableHead>
          <TableHead>{t('Status')}</TableHead>
          <TableHead>{t('Author')}</TableHead>
          <TableHead>{t('Published')}</TableHead>
          <TableHead aria-label="actions" />
        </TableRow>
      </TableHeader>
      <TableBody>
        {versions.data.map((version) => (
          <TableRow key={version.id}>
            <TableCell className="font-mono text-xs">
              v{version.version}
            </TableCell>
            <TableCell>
              <Badge
                tone={version.status === 'published' ? 'success' : 'default'}
              >
                {version.status}
              </Badge>
            </TableCell>
            <TableCell className="text-xs">{version.createdBy}</TableCell>
            <TableCell className="text-xs text-muted-foreground">
              {version.publishedAt
                ? new Date(version.publishedAt).toLocaleString()
                : '—'}
            </TableCell>
            <TableCell className="text-right">
              <Button
                variant="ghost"
                loading={busy === version.version}
                onClick={() => rollback(version.version)}
              >
                {t('Rollback')}
              </Button>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function ApplicationCredentialsTab({ app }: { app: AppRecord }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const keys = useApi<ApiKeyRecord[]>(`/apps/${app.appId}/api-keys`);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [expires, setExpires] = useState('30');
  const [scopes, setScopes] = useState('gateway:chat');
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingRevoke, setPendingRevoke] = useState<ApiKeyRecord | null>(null);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const result = await api<{ key: string; record: ApiKeyRecord }>(
        `/apps/${app.appId}/api-keys`,
        {
          method: 'POST',
          body: {
            name: name.trim(),
            scopes: scopes
              .split(',')
              .map((entry) => entry.trim())
              .filter(Boolean),
            expiresInDays: expires ? Number(expires) : undefined,
          },
        },
      );
      setSecret(result.key);
      setName('');
      keys.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async () => {
    if (!pendingRevoke) return;
    setBusy(true);
    try {
      await api(`/apps/${app.appId}/api-keys/${pendingRevoke.id}`, {
        method: 'DELETE',
      });
      toast(t('Credential revoked'), 'success');
      setPendingRevoke(null);
      keys.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setBusy(false);
    }
  };

  const rotate = async (record: ApiKeyRecord) => {
    setBusy(true);
    try {
      const result = await api<{ key: string; previousExpiresAt: number }>(
        `/apps/${app.appId}/api-keys/${record.id}/rotate?graceSeconds=86400`,
        { method: 'POST' },
      );
      setSecret(result.key);
      keys.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <Card
        title={t('Application credentials')}
        subtitle={t(
          'Keys are bound to this application. The secret is shown once and never returned again.',
        )}
        actions={
          <Button
            variant="primary"
            icon={<Plus className="size-4" />}
            onClick={() => setOpen(true)}
          >
            {t('Create credential')}
          </Button>
        }
        padded={false}
      >
        {keys.loading && <Spinner />}
        {keys.error && (
          <p className="p-4 text-sm text-danger-11">{keys.error}</p>
        )}
        {keys.data && keys.data.length === 0 && (
          <EmptyState
            icon={<KeyRound className="size-5" />}
            title={t('No credentials')}
            description={t(
              'Create a key to call the gateway as this application.',
            )}
          />
        )}
        {(keys.data ?? []).length > 0 && (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('Name')}</TableHead>
                <TableHead>{t('Prefix')}</TableHead>
                <TableHead>{t('Scopes')}</TableHead>
                <TableHead>{t('Last used')}</TableHead>
                <TableHead>{t('Status')}</TableHead>
                <TableHead aria-label="actions" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {(keys.data ?? []).map((record) => {
                const expired =
                  record.expiresAt !== null &&
                  record.expiresAt < Date.now() / 1000;
                const status = record.revokedAt
                  ? 'revoked'
                  : expired
                    ? 'expired'
                    : 'active';
                return (
                  <TableRow key={record.id}>
                    <TableCell className="font-medium">{record.name}</TableCell>
                    <TableCell className="font-mono text-xs">
                      {record.prefix}…
                    </TableCell>
                    <TableCell className="text-xs">
                      {record.scopes.join(', ')}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {record.lastUsedAt
                        ? new Date(record.lastUsedAt).toLocaleString()
                        : '—'}
                    </TableCell>
                    <TableCell>
                      <Badge
                        tone={
                          status === 'active'
                            ? 'success'
                            : status === 'expired'
                              ? 'warning'
                              : 'danger'
                        }
                      >
                        {status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          className="size-8 p-0"
                          disabled={busy || status !== 'active'}
                          onClick={() => rotate(record)}
                          aria-label={t('Rotate credential')}
                        >
                          <RotateCw className="size-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          className="size-8 p-0 text-danger-11"
                          disabled={busy || status === 'revoked'}
                          onClick={() => setPendingRevoke(record)}
                          aria-label={t('Revoke credential')}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>

      <Modal
        open={open}
        title={t('Create credential')}
        onClose={() => setOpen(false)}
        footer={
          <>
            <Button onClick={() => setOpen(false)}>{t('Cancel')}</Button>
            <Button variant="primary" loading={busy} form="credential-form">
              {t('Create')}
            </Button>
          </>
        }
      >
        <form
          id="credential-form"
          className="flex flex-col gap-4"
          onSubmit={create}
        >
          <Field label={t('Name')}>
            <Input
              autoFocus
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
          <Field
            label={t('Scopes')}
            hint={t('Comma separated, e.g. gateway:chat, pii:detect')}
          >
            <Input
              value={scopes}
              onChange={(event) => setScopes(event.target.value)}
            />
          </Field>
          <Field
            label={t('Expires in days')}
            hint={t('Empty means no expiry.')}
          >
            <Input
              type="number"
              min={1}
              value={expires}
              onChange={(event) => setExpires(event.target.value)}
            />
          </Field>
        </form>
      </Modal>

      <Modal
        open={pendingRevoke !== null}
        title={t('Revoke credential')}
        onClose={() => setPendingRevoke(null)}
        footer={
          <>
            <Button onClick={() => setPendingRevoke(null)}>
              {t('Cancel')}
            </Button>
            <Button variant="danger" loading={busy} onClick={revoke}>
              {t('Revoke')}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">
          {t('Revoke "{{name}}"? Services using it stop authenticating.', {
            name: pendingRevoke?.name ?? '',
          })}
        </p>
      </Modal>

      <Modal
        open={secret !== null}
        title={t('Copy the secret now')}
        onClose={() => setSecret(null)}
        footer={
          <Button variant="primary" onClick={() => setSecret(null)}>
            {t('Done')}
          </Button>
        }
      >
        <p className="mb-3 text-sm text-muted-foreground">
          {t('This is the only time the full key is shown.')}
        </p>
        <div className="flex items-center gap-2 rounded-lg border border-border bg-accent/40 p-3">
          <code className="flex-1 break-all font-mono text-xs">{secret}</code>
          <CopyButton value={secret ?? ''} label={t('Copy key')} />
        </div>
      </Modal>
    </div>
  );
}

export function ApplicationPlaygroundTab({ app }: { app: AppRecord }) {
  const { t } = useTranslation();
  const [text, setText] = useState(
    'Contact Rahul Sharma at rahul.sharma@example.com or +91 98450 12345.',
  );
  const [mode, setMode] = useState<'detect' | 'anonymize'>('detect');
  const [busy, setBusy] = useState(false);
  const [entities, setEntities] = useState<DetectedEntity[]>([]);
  const [output, setOutput] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [latency, setLatency] = useState<number | null>(null);
  const [simulation, setSimulation] = useState<PolicySimulation | null>(null);
  const policy = useApi<EffectivePolicyResponse>(
    `/policies/effective/${app.appId}`,
  );
  const actions = (policy.data?.effective?.actions ?? {}) as Record<
    string,
    string
  >;
  const strategies = (policy.data?.effective?.strategies ?? {}) as Record<
    string,
    string
  >;
  const actionFor = (entityType: string): string =>
    actions[entityType] ??
    (strategies[entityType]
      ? `transform:${strategies[entityType]}`
      : 'transform:replace');

  const simulate = async () => {
    if (!entities.length) return;
    try {
      const result = await api<PolicySimulation>('/policies/simulate', {
        method: 'POST',
        body: {
          appId: app.appId,
          entities: entities.map((entity) => ({
            entityType: entity.entityType,
            score: entity.score,
          })),
        },
      });
      setSimulation(result);
    } catch (cause) {
      setError(errorMessage(cause));
    }
  };

  const run = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const started = performance.now();
    try {
      if (mode === 'detect') {
        const result = await api<{ entities: DetectedEntity[] }>('/detect', {
          method: 'POST',
          body: { text },
          headers: { 'X-App-Id': app.appId },
        });
        setEntities(result.entities);
        setOutput(null);
      } else {
        const result = await api<AnonymizeResponse>('/anonymize_unique', {
          method: 'POST',
          body: { text },
          headers: { 'X-App-Id': app.appId },
        });
        setEntities(result.entities);
        setOutput(result.anonymizedText);
      }
      setLatency(performance.now() - started);
      setSimulation(null);
    } catch (cause) {
      setError(errorMessage(cause));
      setEntities([]);
      setOutput(null);
    } finally {
      setBusy(false);
    }
  };

  const highlighted = useMemo(() => {
    if (!entities.length) return text;
    const sorted = [...entities].sort((a, b) => a.start - b.start);
    let cursor = 0;
    let output = '';
    for (const entity of sorted) {
      output += text.slice(cursor, entity.start);
      output += text.slice(entity.start, entity.end);
      cursor = entity.end;
    }
    return output + text.slice(cursor);
  }, [entities, text]);

  return (
    <div className="flex flex-col gap-5">
      <Card
        title={t('Application playground')}
        subtitle={t(
          'Runs with the effective configuration of this application. Nothing is sent to an external model.',
        )}
      >
        <form className="flex flex-col gap-4" onSubmit={run}>
          <Field label={t('Synthetic input')}>
            <Textarea
              rows={4}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <select
              className={SELECT_CLASS}
              value={mode}
              onChange={(event) =>
                setMode(event.target.value as 'detect' | 'anonymize')
              }
              style={{ width: 'auto' }}
            >
              <option value="detect">{t('Detection only')}</option>
              <option value="anonymize">{t('Anonymize')}</option>
            </select>
            <Button type="submit" variant="primary" loading={busy}>
              {t('Run')}
            </Button>
            <Button
              type="button"
              disabled={!entities.length}
              onClick={simulate}
            >
              {t('Simulate policy')}
            </Button>
            {latency !== null && (
              <span className="text-xs text-muted-foreground">
                {latency.toFixed(1)} ms · {t('configuration')} v
                {app.configVersion}
              </span>
            )}
          </div>
        </form>
        {error && <p className="mt-3 text-sm text-danger-11">{error}</p>}
      </Card>

      {entities.length > 0 && (
        <Card title={t('Detected entities')} padded={false}>
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('Type')}</TableHead>
                <TableHead>{t('Value')}</TableHead>
                <TableHead>{t('Confidence')}</TableHead>
                <TableHead>{t('Detector')}</TableHead>
                <TableHead>{t('Applied action')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entities.map((entity, index) => (
                <TableRow key={`${entity.entityType}-${entity.start}-${index}`}>
                  <TableCell>
                    <Badge tone="info">{entity.entityType}</Badge>
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {text.slice(entity.start, entity.end)}
                  </TableCell>
                  <TableCell className="text-xs">
                    {(entity.score * 100).toFixed(1)}%
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {entity.recognizer ?? t('unavailable')}
                    {entity.detectorCategory
                      ? ` (${entity.detectorCategory})`
                      : ''}
                    {entity.model ? ` · ${entity.model}` : ''}
                    {entity.sources && entity.sources.length > 1
                      ? ` +${entity.sources.length - 1}`
                      : ''}
                  </TableCell>
                  <TableCell className="text-xs">
                    {actionFor(entity.entityType)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}

      {simulation && (
        <Card title={t('Policy simulation')}>
          <div className="mb-2 flex gap-2">
            <Badge tone={simulation.blocked ? 'danger' : 'success'}>
              {simulation.blocked ? 'blocked' : 'allowed'}
            </Badge>
            {simulation.quarantined && (
              <Badge tone="warning">quarantined</Badge>
            )}
            <Badge tone="default">{simulation.transformed} transformed</Badge>
          </div>
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('Entity')}</TableHead>
                <TableHead>{t('Decision')}</TableHead>
                <TableHead>{t('Reason')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {simulation.decisions.map((decision) => (
                <TableRow key={decision.index}>
                  <TableCell>{decision.entityType}</TableCell>
                  <TableCell>
                    <Badge
                      tone={
                        decision.decision === 'block'
                          ? 'danger'
                          : decision.decision === 'quarantine'
                            ? 'warning'
                            : 'default'
                      }
                    >
                      {decision.decision}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {decision.reason}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}

      {output !== null && (
        <Card title={t('Protected output')}>
          <pre className="whitespace-pre-wrap rounded-lg border border-border bg-accent/40 p-3 text-sm">
            {output}
          </pre>
        </Card>
      )}
      <Card title={t('Highlighted input')}>
        <pre className="whitespace-pre-wrap text-sm">{highlighted}</pre>
      </Card>
    </div>
  );
}

export function ApplicationAnalyticsTab({ app }: { app: AppRecord }) {
  const { t } = useTranslation();
  const [days, setDays] = useState('7');
  const since = new Date(Date.now() - Number(days) * 86_400_000).toISOString();
  const metrics = useApi<AppMetrics>(
    `/apps/${app.appId}/metrics?since=${encodeURIComponent(since)}`,
  );
  return (
    <div className="flex flex-col gap-5">
      <Card
        title={t('Application analytics')}
        subtitle={t(
          'Only aggregates backed by stored data are shown. Missing metrics are listed explicitly.',
        )}
        actions={
          <select
            className={SELECT_CLASS}
            style={{ width: 'auto' }}
            value={days}
            onChange={(event) => setDays(event.target.value)}
          >
            <option value="1">{t('Last 24 hours')}</option>
            <option value="7">{t('Last 7 days')}</option>
            <option value="30">{t('Last 30 days')}</option>
            <option value="90">{t('Last 90 days')}</option>
          </select>
        }
      >
        {metrics.loading && <Spinner />}
        {metrics.error && (
          <p className="text-sm text-danger-11">{metrics.error}</p>
        )}
        {metrics.data && (
          <div className="flex flex-col gap-4">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <MetricCard
                label={t('Usage events')}
                value={metrics.data.usageEvents}
                hint={metrics.data.source}
              />
              <MetricCard
                label={t('Input tokens')}
                value={metrics.data.inputTokens}
                hint=""
              />
              <MetricCard
                label={t('Output tokens')}
                value={metrics.data.outputTokens}
                hint=""
              />
              <MetricCard
                label={t('Audit events')}
                value={metrics.data.auditEvents}
                hint=""
              />
            </div>
            {(metrics.data.byEndpoint ?? []).length > 0 && (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>{t('Endpoint')}</TableHead>
                    <TableHead>{t('Events')}</TableHead>
                    <TableHead>{t('Tokens')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {metrics.data.byEndpoint.map((entry) => (
                    <TableRow key={entry.endpoint}>
                      <TableCell className="font-mono text-xs">
                        {entry.endpoint}
                      </TableCell>
                      <TableCell>{entry.events}</TableCell>
                      <TableCell>{entry.tokens}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <div className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
              <strong className="text-foreground">{t('Unavailable')}:</strong>{' '}
              {metrics.data.unavailable.join(', ')}
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}

export function ApplicationAuditTab({ app }: { app: AppRecord }) {
  const { t } = useTranslation();
  const [action, setAction] = useState('');
  const path = `/apps/${app.appId}/audit?limit=200${action ? `&action=${encodeURIComponent(action)}` : ''}`;
  const audit = useApi<AuditEntry[]>(path);
  return (
    <Card
      title={t('Application audit history')}
      subtitle={t(
        'Privacy-safe summaries only: no secrets, PII or restored values.',
      )}
      actions={
        <Input
          placeholder={t('Filter by action')}
          value={action}
          onChange={(event) => setAction(event.target.value)}
        />
      }
      padded={false}
    >
      {audit.loading && <Spinner />}
      {audit.error && (
        <p className="p-4 text-sm text-danger-11">{audit.error}</p>
      )}
      {audit.data && audit.data.length === 0 && (
        <EmptyState
          icon={<Activity className="size-5" />}
          title={t('No audit entries')}
          description={t('Application events appear here.')}
        />
      )}
      {(audit.data ?? []).length > 0 && (
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>{t('Timestamp')}</TableHead>
              <TableHead>{t('Action')}</TableHead>
              <TableHead>{t('Actor')}</TableHead>
              <TableHead>{t('Details')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(audit.data ?? []).map((entry) => (
              <TableRow key={entry.id}>
                <TableCell className="text-xs text-muted-foreground">
                  {new Date(entry.timestamp).toLocaleString()}
                </TableCell>
                <TableCell className="font-mono text-xs">
                  {entry.action}
                </TableCell>
                <TableCell className="text-xs">{entry.actor}</TableCell>
                <TableCell className="max-w-[420px] truncate text-xs text-muted-foreground">
                  {entry.details}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Card>
  );
}

export function ApplicationSettingsTab({
  app,
  onChanged,
}: {
  app: AppRecord;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState(app.appName);
  const [description, setDescription] = useState(app.description);
  const [tags, setTags] = useState(app.tags.join(', '));
  const [environment, setEnvironment] = useState(app.environment);
  const [appType, setAppType] = useState(app.appType);
  const [cloneOpen, setCloneOpen] = useState(false);
  const [cloneName, setCloneName] = useState(`${app.appName} copy`);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api(`/apps/${app.appId}`, {
        method: 'PATCH',
        body: {
          appName: name.trim(),
          description,
          tags: tags
            .split(',')
            .map((entry) => entry.trim())
            .filter(Boolean),
          environment,
          appType,
        },
      });
      toast(t('Application settings saved'), 'success');
      onChanged();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setBusy(false);
    }
  };

  const lifecycle = async (action: string) => {
    setBusy(true);
    try {
      await api(`/apps/${app.appId}/lifecycle`, {
        method: 'POST',
        body: { action },
      });
      toast(t('Lifecycle updated'), 'success');
      onChanged();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setBusy(false);
    }
  };

  const clone = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api(`/apps/${app.appId}/clone`, {
        method: 'POST',
        body: { appName: cloneName.trim() },
      });
      toast(t('Application cloned'), 'success');
      setCloneOpen(false);
      onChanged();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setBusy(false);
    }
  };

  const nextAction =
    app.status === 'active'
      ? 'disable'
      : app.status === 'disabled'
        ? 'enable'
        : app.status === 'draft'
          ? 'activate'
          : null;

  return (
    <div className="flex flex-col gap-5">
      <Card title={t('General settings')}>
        <form className="flex flex-col gap-4" onSubmit={save}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('Name')}>
              <Input
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </Field>
            <Field label={t('Environment')}>
              <select
                className={SELECT_CLASS}
                value={environment}
                onChange={(event) =>
                  setEnvironment(event.target.value as AppRecord['environment'])
                }
              >
                <option value="development">development</option>
                <option value="staging">staging</option>
                <option value="production">production</option>
              </select>
            </Field>
            <Field label={t('Application type')}>
              <select
                className={SELECT_CLASS}
                value={appType}
                onChange={(event) =>
                  setAppType(event.target.value as AppRecord['appType'])
                }
              >
                {[
                  'general',
                  'customer-support',
                  'hr',
                  'healthcare',
                  'financial',
                  'legal',
                  'developer',
                  'custom',
                ].map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t('Tags')} hint={t('Comma separated.')}>
              <Input
                value={tags}
                onChange={(event) => setTags(event.target.value)}
              />
            </Field>
          </div>
          <Field label={t('Description')}>
            <Textarea
              rows={2}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </Field>
          <div className="flex justify-end">
            <Button type="submit" variant="primary" loading={busy}>
              {t('Save settings')}
            </Button>
          </div>
        </form>
      </Card>

      <Card
        title={t('Lifecycle')}
        subtitle={t(
          'Only active applications process requests. Transitions are enforced by the backend.',
        )}
      >
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={STATUS_TONE[app.status] ?? 'default'}>
            {app.status}
          </Badge>
          {nextAction && (
            <Button loading={busy} onClick={() => lifecycle(nextAction)}>
              {t(nextAction)}
            </Button>
          )}
          {app.status !== 'archived' && (
            <Button
              variant="ghost"
              loading={busy}
              onClick={() => lifecycle('archive')}
            >
              {t('archive')}
            </Button>
          )}
          <Button
            variant="ghost"
            icon={<Link2 className="size-4" />}
            onClick={() => setCloneOpen(true)}
          >
            {t('Clone')}
          </Button>
        </div>
      </Card>

      <Modal
        open={cloneOpen}
        title={t('Clone application')}
        onClose={() => setCloneOpen(false)}
        footer={
          <>
            <Button onClick={() => setCloneOpen(false)}>{t('Cancel')}</Button>
            <Button variant="primary" loading={busy} form="clone-form">
              {t('Clone')}
            </Button>
          </>
        }
      >
        <form id="clone-form" onSubmit={clone} className="flex flex-col gap-4">
          <Field
            label={t('New application name')}
            hint={t(
              'Configuration is copied. Credentials, sessions, conversations and usage are not.',
            )}
          >
            <Input
              autoFocus
              required
              value={cloneName}
              onChange={(event) => setCloneName(event.target.value)}
            />
          </Field>
        </form>
      </Modal>
    </div>
  );
}

export function ApplicationStatusBadge({ status }: { status: string }) {
  return <Badge tone={STATUS_TONE[status] ?? 'default'}>{status}</Badge>;
}

export function ApplicationDevCenter({ app }: { app: AppRecord }) {
  const { t } = useTranslation();
  const base = `${getSettings().baseUrl.replace(/\/$/, '')}/v1`;
  const python = `import os
from openai import OpenAI

client = OpenAI(
    base_url="${base}",
    api_key=os.environ["PII_SHIELD_API_KEY"],
    default_headers={"X-App-Id": "${app.appId}"},
)
response = client.chat.completions.create(
    model="${app.settings.defaultModel ?? '<model>'}",
    messages=[{"role": "user", "content": "My email is rahul@example.com"}],
)`;
  const typescript = `import OpenAI from "openai";

const client = new OpenAI({
  baseURL: "${base}",
  apiKey: process.env.PII_SHIELD_API_KEY,
  defaultHeaders: { "X-App-Id": "${app.appId}" },
});
const response = await client.chat.completions.create({
  model: "${app.settings.defaultModel ?? '<model>'}",
  messages: [{ role: "user", content: "My email is rahul@example.com" }],
});`;
  const curl = `curl ${base}/chat/completions \\
  -H "Authorization: Bearer $PII_SHIELD_API_KEY" \\
  -H "X-App-Id: ${app.appId}" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"${app.settings.defaultModel ?? '<model>'}","messages":[{"role":"user","content":"My email is rahul@example.com"}]}'`;
  return (
    <div className="flex flex-col gap-5">
      <Card
        title={t('Developer integration')}
        subtitle={t(
          'Examples use this application id and the gateway base URL. Secrets are never embedded.',
        )}
      >
        <div className="flex flex-col gap-4">
          {[
            [t('OpenAI Python SDK'), python],
            [t('OpenAI TypeScript SDK'), typescript],
            ['cURL', curl],
          ].map(([label, code]) => (
            <div key={String(label)} className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <strong className="text-sm">{label}</strong>
                <CopyButton value={String(code)} label={t('Copy')} />
              </div>
              <pre className="overflow-auto rounded-lg border border-border bg-accent/40 p-3 text-xs">
                {code}
              </pre>
            </div>
          ))}
        </div>
      </Card>
      <Card title={t('Credential test')}>
        <CredentialTest app={app} />
      </Card>
      <Card title={t('Supported OpenAI features')}>
        <ul className="list-inside list-disc text-sm text-muted-foreground">
          <li>{t('/v1/models, /v1/chat/completions (JSON + SSE)')}</li>
          <li>{t('System, developer, user, assistant and tool messages')}</li>
          <li>{t('Tools, tool_choice, structured JSON output, metadata')}</li>
          <li>
            {t('Unsupported fields are rejected with 400, never forwarded')}
          </li>
        </ul>
      </Card>
    </div>
  );
}

function CredentialTest({ app }: { app: AppRecord }) {
  const { t } = useTranslation();
  const [result, setResult] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    setResult(null);
    try {
      const detected = await api<{ entities: DetectedEntity[] }>('/detect', {
        method: 'POST',
        body: { text: 'Test contact: rahul@example.com' },
        headers: { 'X-App-Id': app.appId },
      });
      setResult(
        t('Detection succeeded: {{count}} entities.', {
          count: detected.entities.length,
        }),
      );
    } catch (cause) {
      setResult(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        {t(
          'Runs a synthetic detection request with the current console credential.',
        )}
      </p>
      <div className="flex items-center gap-3">
        <Button
          loading={busy}
          icon={<Terminal className="size-4" />}
          onClick={run}
        >
          {t('Test detection')}
        </Button>
        {result && (
          <span className="text-sm text-muted-foreground">{result}</span>
        )}
      </div>
    </div>
  );
}

export const V2_TAB_ICONS = {
  overview: CheckCircle2,
  policy: ShieldCheck,
  gateway: Link2,
  credentials: KeyRound,
  playground: Terminal,
  analytics: BarChart3,
  audit: Activity,
  settings: TriangleAlert,
  dev: BookOpen,
  unavailable: XCircle,
};
