import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  History,
  Play,
  Plus,
  RotateCcw,
  Send,
  ShieldCheck,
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/ui/table';
import { Textarea } from '../../components/ui/textarea';
import { useToast } from '../../components/custom/toast';
import { useApi } from '../../hooks/use-api';
import { api, errorMessage } from '../../lib/api';
import { getActiveProjectId } from '../../lib/project';
import {
  AppListResponse,
  PolicyDiff,
  PolicySimulation,
  PolicyVersion,
  Project,
} from '../../lib/types';

type ScopeType = 'platform' | 'project' | 'application';

const TEMPLATE = `{
  "strategies": {},
  "mandatoryRecognizers": [],
  "confidenceThresholds": {},
  "allowList": [],
  "entityTypeAllowList": [],
  "actions": {}
}`;

const DEFAULT_ENTITIES = `[
  { "entityType": "EMAIL_ADDRESS", "score": 0.95 },
  { "entityType": "PERSON", "score": 0.5 }
]`;

export default function PolicyPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  const [scopeType, setScopeType] = useState<ScopeType>(() => {
    const scope = searchParams.get('scope');
    return scope === 'application' || scope === 'project' ? scope : 'platform';
  });
  const [selectedApp, setSelectedApp] = useState(
    () => searchParams.get('appId') ?? '',
  );
  const [editor, setEditor] = useState<{
    version?: number;
    text: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [simulation, setSimulation] = useState<PolicySimulation | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [entitiesText, setEntitiesText] = useState(DEFAULT_ENTITIES);
  const [requestText, setRequestText] = useState('');
  const [diff, setDiff] = useState<PolicyDiff | null>(null);

  const appsApi = useApi<AppListResponse>('/apps?pageSize=100');
  const projectsApi = useApi<Project[]>('/projects');
  const activeProject = getActiveProjectId();
  const projectId = activeProject ?? projectsApi.data?.[0]?.id ?? '';
  const scopeId =
    scopeType === 'platform'
      ? 'platform'
      : scopeType === 'project'
        ? projectId
        : selectedApp;

  const versionsApi = useApi<PolicyVersion[]>(
    scopeId ? `/policies/${scopeType}/${scopeId}` : null,
  );
  const versions = useMemo(() => versionsApi.data ?? [], [versionsApi.data]);
  const published = versions.find((version) => version.status === 'published');

  const openEditor = (version?: PolicyVersion) => {
    setEditor({
      version: version?.version,
      text: version ? JSON.stringify(version.document, null, 2) : TEMPLATE,
    });
  };

  const parseDocument = (): Record<string, unknown> | null => {
    if (!editor) return null;
    try {
      return JSON.parse(editor.text) as Record<string, unknown>;
    } catch (cause) {
      toast(`${t('Invalid JSON')}: ${errorMessage(cause)}`, 'error');
      return null;
    }
  };

  const createDraft = async () => {
    const document = parseDocument();
    if (!document || !scopeId) return;
    setSaving(true);
    try {
      await api(`/policies/${scopeType}/${scopeId}/draft`, {
        method: 'POST',
        body: { document },
      });
      toast(t('Policy draft created'), 'success');
      setEditor(null);
      versionsApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setSaving(false);
    }
  };

  const publish = async (version: number) => {
    try {
      await api(`/policies/${scopeType}/${scopeId}/publish/${version}`, {
        method: 'POST',
      });
      toast(t('Policy published'), 'success');
      versionsApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    }
  };

  const rollback = async (version: number) => {
    try {
      await api(`/policies/${scopeType}/${scopeId}/rollback/${version}`, {
        method: 'POST',
      });
      toast(t('Policy rolled back'), 'success');
      versionsApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    }
  };

  const compare = async (from: number, to: number) => {
    try {
      setDiff(
        await api<PolicyDiff>(
          `/policies/${scopeType}/${scopeId}/diff/${from}/${to}`,
        ),
      );
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    }
  };

  const simulate = async () => {
    let entities: unknown;
    let request: unknown;
    try {
      entities = JSON.parse(entitiesText);
      request = requestText.trim() ? JSON.parse(requestText) : undefined;
    } catch (cause) {
      toast(`${t('Invalid JSON')}: ${errorMessage(cause)}`, 'error');
      return;
    }
    setSimulating(true);
    try {
      const result = await api<PolicySimulation>('/policies/simulate', {
        method: 'POST',
        body: {
          ...(scopeType === 'application' && selectedApp
            ? { appId: selectedApp }
            : {}),
          ...(request ? { request } : {}),
          entities,
        },
      });
      setSimulation(result);
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setSimulating(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t('Policies')}
        subtitle={t(
          'Versioned privacy policy per scope. Lower scopes can only tighten the platform policy.',
        )}
      />

      <Card className="flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          {(['platform', 'project', 'application'] as ScopeType[]).map(
            (scope) => (
              <Button
                key={scope}
                type="button"
                variant={scopeType === scope ? 'primary' : 'secondary'}
                onClick={() => setScopeType(scope)}
              >
                {t(scope)}
              </Button>
            ),
          )}
          {scopeType === 'application' && (
            <select
              aria-label={t('Application')}
              className="h-8 rounded-md border border-gray-8 bg-gray-1 px-2 text-sm"
              value={selectedApp}
              onChange={(event) => setSelectedApp(event.target.value)}
            >
              <option value="">{t('Select an application')}</option>
              {(appsApi.data?.items ?? []).map((app) => (
                <option key={app.appId} value={app.appId}>
                  {app.appName}
                </option>
              ))}
            </select>
          )}
          <span className="text-xs text-gray-11">
            {scopeType === 'platform'
              ? t('Applies to every tenant')
              : scopeType === 'project'
                ? projectId || t('No project selected')
                : selectedApp || t('No application selected')}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm text-gray-11">
          <Badge tone={published ? 'success' : 'default'}>
            {published
              ? `${t('Published')} v${published.version}`
              : t('No published policy')}
          </Badge>
          <Button
            type="button"
            icon={<Plus className="size-4" />}
            onClick={() => openEditor()}
            disabled={!scopeId}
          >
            {t('New draft')}
          </Button>
        </div>
      </Card>

      <Card className="overflow-hidden">
        {versionsApi.loading ? (
          <Spinner />
        ) : versions.length === 0 ? (
          <EmptyState
            icon={<ShieldCheck />}
            title={t('No policy versions yet')}
            description={t(
              'Create a draft, review the JSON and publish it. Only the published version is enforced.',
            )}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('Version')}</TableHead>
                <TableHead>{t('Status')}</TableHead>
                <TableHead>{t('Created by')}</TableHead>
                <TableHead>{t('Created')}</TableHead>
                <TableHead>{t('Actions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {versions.map((version) => (
                <TableRow key={version.id}>
                  <TableCell className="font-mono">
                    v{version.version}
                  </TableCell>
                  <TableCell>
                    <Badge
                      tone={
                        version.status === 'published'
                          ? 'success'
                          : version.status === 'draft'
                            ? 'warning'
                            : 'default'
                      }
                    >
                      {t(version.status)}
                    </Badge>
                  </TableCell>
                  <TableCell>{version.createdBy}</TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-gray-11">
                    {new Date(version.createdAt).toLocaleString()}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        icon={<History className="size-4" />}
                        onClick={() => openEditor(version)}
                      >
                        {t('View')}
                      </Button>
                      {published && version.status !== 'published' && (
                        <Button
                          type="button"
                          variant="ghost"
                          icon={<History className="size-4" />}
                          onClick={() =>
                            void compare(version.version, published.version)
                          }
                        >
                          {t('Compare')}
                        </Button>
                      )}
                      {version.status !== 'published' && (
                        <Button
                          type="button"
                          variant="ghost"
                          icon={<Send className="size-4" />}
                          onClick={() => void publish(version.version)}
                        >
                          {t('Publish')}
                        </Button>
                      )}
                      {version.status !== 'published' && (
                        <Button
                          type="button"
                          variant="ghost"
                          icon={<RotateCcw className="size-4" />}
                          onClick={() => void rollback(version.version)}
                        >
                          {t('Rollback')}
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>

      <Card className="flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-sm font-semibold">
              {t('Dry-run simulation')}
            </div>
            <p className="text-xs text-gray-11">
              {t(
                'Evaluate synthetic entities against the effective policy. Nothing is stored.',
              )}
            </p>
          </div>
          <Button
            type="button"
            icon={<Play className="size-4" />}
            loading={simulating}
            onClick={() => void simulate()}
          >
            {t('Simulate')}
          </Button>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label={t('Entities (JSON)')}>
            <Textarea
              className="font-mono text-xs"
              minRows={5}
              maxRows={10}
              value={entitiesText}
              onChange={(event) => setEntitiesText(event.target.value)}
            />
          </Field>
          <Field label={t('Request policy override (JSON, optional)')}>
            <Textarea
              className="font-mono text-xs"
              minRows={5}
              maxRows={10}
              value={requestText}
              onChange={(event) => setRequestText(event.target.value)}
            />
          </Field>
        </div>
        {simulation && (
          <div className="rounded-lg border border-gray-6 bg-gray-2 p-3">
            <div className="mb-2 flex flex-wrap gap-2 text-xs">
              <Badge tone={simulation.blocked ? 'danger' : 'success'}>
                {simulation.blocked ? t('Would block') : t('Would not block')}
              </Badge>
              <Badge tone="default">
                {t('Transformed')}: {simulation.transformed}
              </Badge>
              <Badge tone="default">
                {t('Allowed')}: {simulation.allowed}
              </Badge>
            </div>
            <pre className="max-h-64 overflow-auto text-xs">
              {JSON.stringify(simulation.decisions, null, 2)}
            </pre>
          </div>
        )}
      </Card>

      <Modal
        open={editor !== null}
        title={
          editor?.version
            ? `${t('Policy version')} v${editor.version}`
            : t('New policy draft')
        }
        onClose={() => setEditor(null)}
        footer={
          <>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setEditor(null)}
            >
              {t('Cancel')}
            </Button>
            <Button
              type="button"
              loading={saving}
              onClick={() => void createDraft()}
            >
              {t('Save draft')}
            </Button>
          </>
        }
      >
        <Textarea
          className="font-mono text-xs"
          minRows={16}
          maxRows={30}
          value={editor?.text ?? ''}
          onChange={(event) =>
            setEditor((current) =>
              current ? { ...current, text: event.target.value } : current,
            )
          }
        />
      </Modal>

      <Modal
        open={diff !== null}
        title={t('Policy changes')}
        onClose={() => setDiff(null)}
      >
        {diff && (
          <div className="flex flex-col gap-2">
            <p className="text-xs text-gray-11">
              v{diff.from} → v{diff.to}
            </p>
            {diff.changes.length === 0 ? (
              <p className="text-sm text-gray-11">{t('No changes')}</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t('Path')}</TableHead>
                    <TableHead>{t('Change')}</TableHead>
                    <TableHead>{t('From')}</TableHead>
                    <TableHead>{t('To')}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {diff.changes.map((change) => (
                    <TableRow key={`${change.path}-${change.kind}`}>
                      <TableCell className="font-mono text-xs">
                        {change.path || '·'}
                      </TableCell>
                      <TableCell>
                        <Badge
                          tone={
                            change.kind === 'added'
                              ? 'success'
                              : change.kind === 'removed'
                                ? 'danger'
                                : 'warning'
                          }
                        >
                          {t(change.kind)}
                        </Badge>
                      </TableCell>
                      <TableCell className="max-w-40 truncate font-mono text-xs">
                        {change.from === undefined
                          ? '·'
                          : JSON.stringify(change.from)}
                      </TableCell>
                      <TableCell className="max-w-40 truncate font-mono text-xs">
                        {change.to === undefined
                          ? '·'
                          : JSON.stringify(change.to)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
