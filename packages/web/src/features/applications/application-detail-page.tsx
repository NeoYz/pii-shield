import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  Check,
  Cpu,
  KeyRound,
  Plus,
  Save,
  ShieldAlert,
  Tags,
  Trash2,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CopyButton,
  EmptyState,
  Field,
  Modal,
  PageHeader,
  Spinner,
} from '../../components/ui';
import { Input } from '../../components/ui/input';
import { Textarea } from '../../components/ui/textarea';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../components/ui/tabs';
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
import { cn } from '../../lib/utils';
import {
  AppRecord,
  NerBackendsResponse,
  STRATEGIES,
  Strategy,
} from '../../lib/types';
import {
  ApplicationAnalyticsTab,
  ApplicationAuditTab,
  ApplicationCredentialsTab,
  ApplicationDevCenter,
  ApplicationGatewayTab,
  ApplicationOverviewTab,
  ApplicationPlaygroundTab,
  ApplicationPolicyTab,
  ApplicationSettingsTab,
  ApplicationStatusBadge,
} from './application-v2-tabs';

type Tab =
  | 'overview'
  | 'policy'
  | 'strategies'
  | 'allow-lists'
  | 'ner'
  | 'gateway'
  | 'credentials'
  | 'playground'
  | 'analytics'
  | 'audit'
  | 'dev'
  | 'settings'
  | 'danger';

const STRATEGY_HINTS: Record<Strategy, string> = {
  replace: 'Replace with a numbered placeholder ({{TYPE_n}}) — reversible.',
  hash: 'Replace with a tenant-scoped HMAC pseudonym. Restoration needs the retained mapping.',
  encrypt:
    'Replace with an encrypted token — reversible via the session mapping.',
  fake: 'Replace with realistic fake data of the same type.',
  mask: 'Keep the last 4 characters, mask the rest (best-effort reversible).',
  redact: 'Irreversibly redact with [REDACTED_TYPE] — no mapping is kept.',
};

const NER_BACKEND_LABELS: Record<string, { label: string; hint: string }> = {
  llm: {
    label: 'LLM',
    hint: 'OpenAI-compatible endpoint. Sends the text off-process.',
  },
  transformers: {
    label: 'Transformers.js (ONNX)',
    hint: 'Local BERT NER model. Nothing leaves the process.',
  },
  presidio: {
    label: 'Presidio sidecar',
    hint: 'spaCy / Stanza / Transformers via the NER sidecar.',
  },
};

const SELECT_CLASS =
  'h-9 w-full rounded-lg border border-gray-8 bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-gray-8 focus-visible:ring-[3px] focus-visible:ring-gray-8/50 dark:bg-gray-6/30';

export default function AppDetailPage() {
  const { t } = useTranslation();
  const { appId } = useParams<{ appId: string }>();
  const navigate = useNavigate();
  const { toast } = useToast();

  const appApi = useApi<AppRecord>(appId ? `/apps/${appId}` : null);
  const entitiesApi = useApi<string[]>('/supported-entities');
  const nerApi = useApi<NerBackendsResponse>('/ner-backends');
  const app = appApi.data;
  const supported = entitiesApi.data ?? [];

  const [tab, setTab] = useState<Tab>('overview');
  const [busy, setBusy] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [newEntity, setNewEntity] = useState('');
  const [newStrategy, setNewStrategy] = useState<Strategy>('replace');
  const configEntries = useMemo(
    () =>
      Object.entries(app?.config ?? {}).sort(([a], [b]) => a.localeCompare(b)),
    [app?.config],
  );

  const [allowText, setAllowText] = useState('');
  const [typeSelection, setTypeSelection] = useState<string[]>([]);
  const [keywordJson, setKeywordJson] = useState('{}');
  const [nerSelection, setNerSelection] = useState<string[]>([]);

  useEffect(() => {
    if (!app) return;
    setAllowText(app.allowList.join('\n'));
    setTypeSelection(app.entityTypeAllowList);
    setKeywordJson(JSON.stringify(app.entityKeywordAllowList, null, 2));
    setNerSelection(app.nerBackends ?? []);
  }, [app]);

  if (appApi.error) {
    return (
      <div className="flex flex-col gap-4">
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-3 text-sm text-danger-11">
          {appApi.error}
        </div>
        <Link
          to="/apps"
          className="inline-flex w-fit items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground hover:no-underline"
        >
          <ArrowLeft className="size-3.5" /> {t('Back to applications')}
        </Link>
      </div>
    );
  }

  if (!app) {
    return (
      <div className="py-10">
        <Spinner label={t('Loading application…')} />
      </div>
    );
  }

  const updateStrategy = async (entityType: string, strategy: Strategy) => {
    setBusy(`strategy:${entityType}`);
    try {
      await api(`/apps/${app.appId}/config`, {
        method: 'POST',
        body: { entityType, strategy },
      });
      toast(`${entityType} → ${strategy}`, 'success');
      appApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setBusy(null);
    }
  };

  const addEntity = async (event: FormEvent) => {
    event.preventDefault();
    const entityType = newEntity.trim().toUpperCase().replace(/\s+/g, '_');
    if (!entityType) return;
    await updateStrategy(entityType, newStrategy);
    setNewEntity('');
  };

  const saveAllowList = async () => {
    const allowList = allowText
      .split(/[\n,]/)
      .map((term) => term.trim())
      .filter(Boolean);
    setBusy('allow-list');
    try {
      await api(`/apps/${app.appId}/allow-list`, {
        method: 'POST',
        body: { allowList },
      });
      toast(t('Allow-list saved'), 'success');
      appApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setBusy(null);
    }
  };

  const saveTypeAllowList = async () => {
    setBusy('type-allow-list');
    try {
      await api(`/apps/${app.appId}/entity-type-allow-list`, {
        method: 'POST',
        body: { entityTypeAllowList: typeSelection },
      });
      toast(t('Entity-type allow-list saved'), 'success');
      appApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setBusy(null);
    }
  };

  const saveKeywordAllowList = async () => {
    let parsed: Record<string, string[]>;
    try {
      parsed = JSON.parse(keywordJson) as Record<string, string[]>;
      if (
        parsed === null ||
        Array.isArray(parsed) ||
        typeof parsed !== 'object'
      ) {
        throw new Error(
          'Expected a JSON object: { "ENTITY_TYPE": ["value", …] }',
        );
      }
      if (Object.values(parsed).some((value) => !Array.isArray(value))) {
        throw new Error('Every value must be an array of strings.');
      }
    } catch (cause) {
      toast(errorMessage(cause), 'error');
      return;
    }
    setBusy('keyword-allow-list');
    try {
      await api(`/apps/${app.appId}/entity-keyword-allow-list`, {
        method: 'POST',
        body: { entityKeywordAllowList: parsed },
      });
      toast(t('Entity-keyword allow-list saved'), 'success');
      appApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setBusy(null);
    }
  };

  const toggleType = (entityType: string) => {
    setTypeSelection((current) =>
      current.includes(entityType)
        ? current.filter((item) => item !== entityType)
        : [...current, entityType],
    );
  };

  const toggleNer = (id: string) => {
    setNerSelection((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    );
  };

  const saveNerBackends = async () => {
    setBusy('ner');
    try {
      await api(`/apps/${app.appId}/ner-backends`, {
        method: 'POST',
        body: { nerBackends: nerSelection },
      });
      toast(t('NER backend selection saved'), 'success');
      appApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setDeleting(true);
    try {
      await api(`/apps/${app.appId}`, { method: 'DELETE' });
      toast(
        t('Application "{{name}}" deleted', { name: app.appName }),
        'success',
      );
      navigate('/apps');
    } catch (cause) {
      toast(errorMessage(cause), 'error');
      setDeleting(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <Link
        to="/apps"
        className="inline-flex w-fit items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground hover:no-underline"
      >
        <ArrowLeft className="size-3.5" /> Applications
      </Link>

      <PageHeader
        title={
          <span className="flex items-center gap-3.5">
            <span className="inline-grid size-11 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-primary to-violet-500 text-lg font-bold text-white">
              {app.appName.slice(0, 1).toUpperCase()}
            </span>
            {app.appName}
          </span>
        }
        subtitle={
          <span className="inline-flex items-center gap-1">
            <code className="break-all font-mono text-xs text-muted-foreground">
              {app.appId}
            </code>
            <CopyButton value={app.appId} label="Copy app ID" />
          </span>
        }
        actions={
          <>
            <Badge tone="default">{app.environment}</Badge>
            <ApplicationStatusBadge status={app.status} />
            <Badge tone="info">v{app.configVersion}</Badge>
          </>
        }
      />

      <Tabs value={tab} onValueChange={(value) => setTab(value as Tab)}>
        <TabsList className="flex-wrap">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="policy">Privacy policy</TabsTrigger>
          <TabsTrigger value="strategies">
            <Tags className="size-4" /> {t('Strategies')}
          </TabsTrigger>
          <TabsTrigger value="allow-lists">
            <KeyRound className="size-4" /> {t('Allow-lists')}
          </TabsTrigger>
          <TabsTrigger value="ner">
            <Cpu className="size-4" /> {t('NER backends')}
          </TabsTrigger>
          <TabsTrigger value="gateway">AI gateway</TabsTrigger>
          <TabsTrigger value="credentials">API keys</TabsTrigger>
          <TabsTrigger value="playground">Playground</TabsTrigger>
          <TabsTrigger value="analytics">Analytics</TabsTrigger>
          <TabsTrigger value="audit">Audit log</TabsTrigger>
          <TabsTrigger value="dev">Integration</TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
          <TabsTrigger
            value="danger"
            className="data-[state=active]:border-destructive data-[state=active]:text-destructive"
          >
            <ShieldAlert className="size-4" /> {t('Danger zone')}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <ApplicationOverviewTab app={app} onChanged={appApi.reload} />
        </TabsContent>

        <TabsContent value="policy">
          <ApplicationPolicyTab app={app} />
        </TabsContent>

        <TabsContent value="gateway">
          <ApplicationGatewayTab app={app} onChanged={appApi.reload} />
        </TabsContent>

        <TabsContent value="credentials">
          <ApplicationCredentialsTab app={app} />
        </TabsContent>

        <TabsContent value="playground">
          <ApplicationPlaygroundTab app={app} />
        </TabsContent>

        <TabsContent value="analytics">
          <ApplicationAnalyticsTab app={app} />
        </TabsContent>

        <TabsContent value="audit">
          <ApplicationAuditTab app={app} />
        </TabsContent>

        <TabsContent value="dev">
          <ApplicationDevCenter app={app} />
        </TabsContent>

        <TabsContent value="settings">
          <ApplicationSettingsTab app={app} onChanged={appApi.reload} />
        </TabsContent>

        <TabsContent value="strategies">
          <div className="flex flex-col gap-5">
            <Card
              title={t('Per-entity strategies')}
              subtitle={t(
                'How each detected entity type is transformed for this application.',
              )}
              padded={false}
            >
              {configEntries.length === 0 ? (
                <EmptyState
                  icon={<Tags className="size-5" />}
                  title="No strategies configured"
                  description={t(
                    'Entities default to the “replace” strategy. Add an override below.',
                  )}
                />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>{t('Entity type')}</TableHead>
                      <TableHead>{t('Strategy')}</TableHead>
                      <TableHead>{t('Behaviour')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {configEntries.map(([entityType, strategy]) => (
                      <TableRow key={entityType}>
                        <TableCell>
                          <code className="font-mono text-xs text-muted-foreground">
                            {entityType}
                          </code>
                        </TableCell>
                        <TableCell>
                          <select
                            className={SELECT_CLASS}
                            value={strategy}
                            disabled={busy === `strategy:${entityType}`}
                            onChange={(event) =>
                              updateStrategy(
                                entityType,
                                event.target.value as Strategy,
                              )
                            }
                          >
                            {STRATEGIES.map((option) => (
                              <option key={option} value={option}>
                                {option}
                              </option>
                            ))}
                          </select>
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {t(STRATEGY_HINTS[strategy])}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Card>

            <Card
              title={t('Add or override an entity')}
              subtitle={t('Pick a detected type and its strategy.')}
            >
              <form
                className="flex flex-wrap items-end gap-4"
                onSubmit={addEntity}
              >
                <div className="min-w-[220px] flex-[2]">
                  <Field
                    label="Entity type"
                    hint={t('Free text or one of the supported types.')}
                  >
                    <Input
                      list="supported-entities"
                      value={newEntity}
                      onChange={(event) => setNewEntity(event.target.value)}
                      placeholder="EMAIL_ADDRESS"
                    />
                    <datalist id="supported-entities">
                      {supported.map((entity) => (
                        <option key={entity} value={entity} />
                      ))}
                    </datalist>
                  </Field>
                </div>
                <div className="min-w-[150px] flex-1">
                  <Field label="Strategy">
                    <select
                      className={SELECT_CLASS}
                      value={newStrategy}
                      onChange={(event) =>
                        setNewStrategy(event.target.value as Strategy)
                      }
                    >
                      {STRATEGIES.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <Button
                  type="submit"
                  variant="primary"
                  icon={<Plus className="size-4" />}
                >
                  {t('Apply')}
                </Button>
              </form>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="allow-lists">
          <div className="flex flex-col gap-5">
            <Card
              title={t('Allow-list')}
              subtitle={t(
                'Exact terms that are never anonymized (one per line, or comma-separated).',
              )}
              actions={
                <Button
                  variant="primary"
                  icon={<Save className="size-4" />}
                  loading={busy === 'allow-list'}
                  onClick={saveAllowList}
                >
                  {t('Save')}
                </Button>
              }
            >
              <Textarea
                rows={6}
                value={allowText}
                onChange={(event) => setAllowText(event.target.value)}
                placeholder={'Contoso Bank\nWoodgrove Bank'}
              />
            </Card>

            <Card
              title={t('Entity-type allow-list')}
              subtitle={t(
                'Whole entity types kept in clear text. Overlapping entities are suppressed too.',
              )}
              actions={
                <Button
                  variant="primary"
                  icon={<Save className="size-4" />}
                  loading={busy === 'type-allow-list'}
                  onClick={saveTypeAllowList}
                >
                  {t('Save')}
                </Button>
              }
            >
              <div className="flex flex-wrap gap-1.5">
                {supported.map((entityType) => {
                  const selected = typeSelection.includes(entityType);
                  return (
                    <button
                      key={entityType}
                      type="button"
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                        selected
                          ? 'border-primary/50 bg-primary/15 text-primary'
                          : 'border-border bg-secondary text-muted-foreground hover:border-primary hover:text-foreground',
                      )}
                      onClick={() => toggleType(entityType)}
                    >
                      {selected && <Check className="size-3" />}
                      {entityType}
                    </button>
                  );
                })}
              </div>
              {typeSelection.length > 0 && (
                <p className="mt-2 text-xs text-muted-foreground">
                  {t('{{count}} type(s) selected.', {
                    count: typeSelection.length,
                  })}
                </p>
              )}
            </Card>

            <Card
              title={t('Entity-keyword allow-list')}
              subtitle={t(
                'Skip a specific value only when it is detected as a specific type.',
              )}
              actions={
                <Button
                  variant="primary"
                  icon={<Save className="size-4" />}
                  loading={busy === 'keyword-allow-list'}
                  onClick={saveKeywordAllowList}
                >
                  {t('Save')}
                </Button>
              }
            >
              <Textarea
                className="font-mono text-xs"
                rows={8}
                spellCheck={false}
                value={keywordJson}
                onChange={(event) => setKeywordJson(event.target.value)}
              />
              <p className="mt-2 text-xs text-muted-foreground">
                Format:{' '}
                <code className="font-mono">
                  {
                    '{ "ORGANIZATION": ["Contoso Bank"], "LOCATION": ["India"] }'
                  }
                </code>
              </p>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="ner">
          <Card
            title={t('Async NER backends')}
            subtitle={t(
              'Which extra NER engines this application may use. Leave empty to use every globally enabled backend.',
            )}
            actions={
              <Button
                variant="primary"
                icon={<Save className="size-4" />}
                loading={busy === 'ner'}
                onClick={saveNerBackends}
              >
                {t('Save')}
              </Button>
            }
          >
            <div className="flex flex-col gap-4">
              {(nerApi.data?.backends ?? []).map((backend) => {
                const meta = NER_BACKEND_LABELS[backend.id] ?? {
                  label: backend.id,
                  hint: '',
                };
                return (
                  <label
                    key={backend.id}
                    className={cn(
                      'flex items-center gap-3 rounded-lg border border-border bg-gray-2 p-3.5 transition-colors hover:border-border/80',
                      !backend.enabled && 'cursor-not-allowed opacity-55',
                    )}
                  >
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      checked={nerSelection.includes(backend.id)}
                      disabled={!backend.enabled}
                      onChange={() => toggleNer(backend.id)}
                    />
                    <div className="flex min-w-0 flex-1 flex-col">
                      <strong className="text-sm font-semibold">
                        {t(meta.label)}
                      </strong>
                      <small className="text-xs text-muted-foreground">
                        {t(meta.hint)}
                      </small>
                    </div>
                    <Badge tone={backend.enabled ? 'success' : 'default'}>
                      {backend.enabled ? 'available' : 'disabled globally'}
                    </Badge>
                  </label>
                );
              })}
              {nerApi.error && (
                <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-3 text-sm text-danger-11">
                  {nerApi.error}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="ghost" onClick={() => setNerSelection([])}>
                  {t('Use global defaults')}
                </Button>
                <span className="text-xs text-muted-foreground">
                  Global defaults:{' '}
                  {nerApi.data?.defaults.length
                    ? nerApi.data.defaults.join(', ')
                    : 'none enabled'}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                {t(
                  'The base regex + compromise engine always runs. These backends add extra detections on top of it, and the same allow-lists and overlap rules apply.',
                )}
              </p>
            </div>
          </Card>
        </TabsContent>

        <TabsContent value="danger">
          <Card
            title={t('Delete this application')}
            className="border-destructive/40"
          >
            <p className="mb-4 text-sm text-muted-foreground">
              {t(
                'Deleting {{name}} removes its configuration and allow-lists. Anonymization sessions already created stay available until they expire.',
                { name: app.appName },
              )}
            </p>
            <Button
              variant="danger"
              icon={<Trash2 className="size-4" />}
              onClick={() => setDeleteOpen(true)}
            >
              {t('Delete application')}
            </Button>
          </Card>
        </TabsContent>
      </Tabs>

      <Modal
        open={deleteOpen}
        title="Delete application"
        onClose={() => setDeleteOpen(false)}
        footer={
          <>
            <Button onClick={() => setDeleteOpen(false)}>{t('Cancel')}</Button>
            <Button
              variant="danger"
              loading={deleting}
              onClick={remove}
              icon={<Trash2 className="size-4" />}
            >
              {t('Delete permanently')}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">
          {t(
            'This cannot be undone. Type-safe confirmation is not required, but make sure no service is still sending X-App-Id: {{appId}}…',
            { appId: app.appId.slice(0, 8) },
          )}
        </p>
      </Modal>
    </div>
  );
}
