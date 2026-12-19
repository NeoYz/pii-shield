import { FormEvent, useDeferredValue, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AppWindow,
  Archive,
  ChevronLeft,
  ChevronRight,
  Copy,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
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
import { AppListResponse, AppRecord } from '../../lib/types';
import { ApplicationStatusBadge } from './application-v2-tabs';
import { ApplicationWizard } from './application-wizard';

const SELECT_CLASS =
  'h-9 rounded-lg border border-gray-8 bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-gray-8 focus-visible:ring-[3px] focus-visible:ring-gray-8/50 dark:bg-gray-6/30';

export default function AppsPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [status, setStatus] = useState('');
  const [environment, setEnvironment] = useState('');
  const [appType, setAppType] = useState('');
  const [sort, setSort] = useState('updatedAt');
  const [order, setOrder] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);

  const params = new URLSearchParams();
  if (deferredQuery.trim()) params.set('search', deferredQuery.trim());
  if (status) params.set('status', status);
  if (environment) params.set('environment', environment);
  if (appType) params.set('appType', appType);
  params.set('sort', sort);
  params.set('order', order);
  params.set('page', String(page));
  params.set('pageSize', '20');

  const appsApi = useApi<AppListResponse>(`/apps?${params.toString()}`);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<AppRecord | null>(null);
  const [cloneSource, setCloneSource] = useState<AppRecord | null>(null);
  const [cloneName, setCloneName] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const apps = appsApi.data?.items ?? [];
  const total = appsApi.data?.total ?? 0;
  const pageSize = appsApi.data?.pageSize ?? 20;
  const pages = Math.max(1, Math.ceil(total / pageSize));

  const lifecycle = async (app: AppRecord, action: string) => {
    setBusy(`${app.appId}:${action}`);
    try {
      await api(`/apps/${app.appId}/lifecycle`, {
        method: 'POST',
        body: { action },
      });
      toast(t('Lifecycle updated'), 'success');
      appsApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setBusy(null);
    }
  };

  const clone = async (event: FormEvent) => {
    event.preventDefault();
    if (!cloneSource || !cloneName.trim()) return;
    setBusy('clone');
    try {
      await api(`/apps/${cloneSource.appId}/clone`, {
        method: 'POST',
        body: { appName: cloneName.trim() },
      });
      toast(t('Application cloned'), 'success');
      setCloneSource(null);
      setCloneName('');
      appsApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!pendingDelete) return;
    setBusy('delete');
    try {
      await api(`/apps/${pendingDelete.appId}`, { method: 'DELETE' });
      toast(
        t('Application "{{name}}" deleted', { name: pendingDelete.appName }),
        'success',
      );
      setPendingDelete(null);
      appsApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setBusy(null);
    }
  };

  const resetFilters = () => {
    setQuery('');
    setStatus('');
    setEnvironment('');
    setAppType('');
    setSort('updatedAt');
    setOrder('desc');
    setPage(1);
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t('Applications')}
        subtitle={t(
          'Applications, their privacy configuration, credentials and gateway settings.',
        )}
        actions={
          <>
            <Button
              icon={<RefreshCw className="size-4" />}
              onClick={appsApi.reload}
            >
              {t('Refresh')}
            </Button>
            <Button
              variant="primary"
              icon={<Plus className="size-4" />}
              onClick={() => setWizardOpen(true)}
            >
              {t('Create application')}
            </Button>
          </>
        }
      />

      {appsApi.error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-3 text-sm text-danger-11">
          {appsApi.error}
        </div>
      )}

      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3.5">
          <div className="flex min-w-[220px] flex-1 items-center gap-2 rounded-md border border-border bg-background px-3 py-1.5 text-muted-foreground">
            <Search className="size-4" />
            <input
              className="flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
              placeholder={t('Search by name, slug or app ID…')}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
              }}
            />
          </div>
          <select
            className={SELECT_CLASS}
            aria-label={t('Status')}
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
          >
            <option value="">{t('All statuses')}</option>
            {['draft', 'active', 'disabled', 'archived'].map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
          <select
            className={SELECT_CLASS}
            aria-label={t('Environment')}
            value={environment}
            onChange={(event) => {
              setEnvironment(event.target.value);
              setPage(1);
            }}
          >
            <option value="">{t('All environments')}</option>
            {['development', 'staging', 'production'].map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
          <select
            className={SELECT_CLASS}
            aria-label={t('Application type')}
            value={appType}
            onChange={(event) => {
              setAppType(event.target.value);
              setPage(1);
            }}
          >
            <option value="">{t('All types')}</option>
            {[
              'general',
              'customer-support',
              'hr',
              'healthcare',
              'financial',
              'legal',
              'developer',
              'custom',
            ].map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
          <select
            className={SELECT_CLASS}
            aria-label={t('Sort')}
            value={sort}
            onChange={(event) => setSort(event.target.value)}
          >
            <option value="updatedAt">{t('Last activity')}</option>
            <option value="createdAt">{t('Created')}</option>
            <option value="name">{t('Name')}</option>
            <option value="status">{t('Status')}</option>
            <option value="environment">{t('Environment')}</option>
          </select>
          <Button
            variant="ghost"
            onClick={() =>
              setOrder((current) => (current === 'asc' ? 'desc' : 'asc'))
            }
          >
            {order === 'asc' ? '↑' : '↓'}
          </Button>
          {(query || status || environment || appType) && (
            <Button variant="ghost" onClick={resetFilters}>
              {t('Clear')}
            </Button>
          )}
          <Badge tone="default">
            {total} {t('apps')}
          </Badge>
        </div>

        {appsApi.loading && apps.length === 0 && <Spinner />}

        {!appsApi.loading && apps.length === 0 && (
          <EmptyState
            icon={<AppWindow className="size-5" />}
            title={total === 0 ? t('No applications yet') : t('No matches')}
            description={
              total === 0
                ? t(
                    'Create your first application to give it its own privacy configuration.',
                  )
                : t('Try a different search or filter.')
            }
            action={
              total === 0 ? (
                <Button
                  variant="primary"
                  icon={<Plus className="size-4" />}
                  onClick={() => setWizardOpen(true)}
                >
                  {t('Create application')}
                </Button>
              ) : (
                <Button onClick={resetFilters}>{t('Clear filters')}</Button>
              )
            }
          />
        )}

        {apps.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('Application')}</TableHead>
                <TableHead>{t('Environment')}</TableHead>
                <TableHead>{t('Status')}</TableHead>
                <TableHead>{t('Privacy mode')}</TableHead>
                <TableHead>{t('Detectors')}</TableHead>
                <TableHead>{t('Last activity')}</TableHead>
                <TableHead aria-label="Actions" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {apps.map((app) => (
                <TableRow key={app.appId}>
                  <TableCell>
                    <Link
                      to={`/apps/${app.appId}`}
                      className="flex items-start gap-2.5 font-semibold text-foreground hover:text-primary hover:no-underline"
                    >
                      <span className="inline-grid size-8 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-primary to-violet-500 text-sm font-bold text-white">
                        {app.appName.slice(0, 1).toUpperCase()}
                      </span>
                      <span className="flex min-w-0 flex-col">
                        <span>{app.appName}</span>
                        <span className="truncate text-xs font-normal text-muted-foreground">
                          {app.slug} · {app.description || t('No description')}
                        </span>
                      </span>
                    </Link>
                  </TableCell>
                  <TableCell>
                    <Badge tone="default">{app.environment}</Badge>
                  </TableCell>
                  <TableCell>
                    <ApplicationStatusBadge status={app.status} />
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <span>
                        {Object.keys(app.config).length} {t('strategies')}
                      </span>
                      {!app.settings.restoreEnabled && (
                        <Badge tone="warning">{t('no restore')}</Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {app.nerBackends.length
                      ? app.nerBackends.join(', ')
                      : t('global defaults')}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {new Date(app.updatedAt).toLocaleString()}
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      {app.status === 'active' && (
                        <Button
                          variant="ghost"
                          className="size-8 p-0"
                          loading={busy === `${app.appId}:disable`}
                          aria-label={t('Disable')}
                          title={t('Disable')}
                          onClick={() => lifecycle(app, 'disable')}
                        >
                          <Pause className="size-4" />
                        </Button>
                      )}
                      {app.status === 'disabled' && (
                        <Button
                          variant="ghost"
                          className="size-8 p-0"
                          loading={busy === `${app.appId}:enable`}
                          aria-label={t('Enable')}
                          title={t('Enable')}
                          onClick={() => lifecycle(app, 'enable')}
                        >
                          <Play className="size-4" />
                        </Button>
                      )}
                      {app.status !== 'archived' && (
                        <Button
                          variant="ghost"
                          className="size-8 p-0"
                          loading={busy === `${app.appId}:archive`}
                          aria-label={t('Archive')}
                          title={t('Archive')}
                          onClick={() => lifecycle(app, 'archive')}
                        >
                          <Archive className="size-4" />
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        className="size-8 p-0"
                        aria-label={t('Clone')}
                        title={t('Clone')}
                        onClick={() => {
                          setCloneSource(app);
                          setCloneName(`${app.appName} copy`);
                        }}
                      >
                        <Copy className="size-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        className="size-8 p-0"
                        aria-label={t('Delete application')}
                        title={t('Delete application')}
                        onClick={() => setPendingDelete(app)}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                      <Link
                        to={`/apps/${app.appId}`}
                        aria-label={t('Open application')}
                        className="grid size-8 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
                      >
                        <ChevronRight className="size-4.5" />
                      </Link>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        {total > pageSize && (
          <div className="flex items-center justify-between border-t border-border px-4 py-3 text-sm">
            <span className="text-muted-foreground">
              {t('Page {{page}} of {{pages}}', { page, pages })}
            </span>
            <div className="flex gap-2">
              <Button
                disabled={page <= 1}
                onClick={() => setPage((current) => Math.max(1, current - 1))}
                icon={<ChevronLeft className="size-4" />}
              >
                {t('Previous')}
              </Button>
              <Button
                disabled={page >= pages}
                onClick={() =>
                  setPage((current) => Math.min(pages, current + 1))
                }
              >
                {t('Next')} <ChevronRight className="size-4" />
              </Button>
            </div>
          </div>
        )}
      </Card>

      <ApplicationWizard
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        onCreated={(app) => {
          setWizardOpen(false);
          appsApi.reload();
          navigate(`/apps/${app.appId}`);
        }}
      />

      <Modal
        open={pendingDelete !== null}
        title={t('Delete application')}
        onClose={() => setPendingDelete(null)}
        footer={
          <>
            <Button onClick={() => setPendingDelete(null)}>
              {t('Cancel')}
            </Button>
            <Button
              variant="danger"
              loading={busy === 'delete'}
              onClick={remove}
              icon={<Trash2 className="size-4" />}
            >
              {t('Delete')}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">
          {t(
            'Delete "{{name}}"? Its configuration and credentials are removed. Sessions, conversations, usage and audit records follow the platform retention rules.',
            { name: pendingDelete?.appName ?? '' },
          )}
        </p>
        {pendingDelete?.status === 'active' && (
          <p className="mt-2 text-sm text-danger-11">
            {t('Active applications must be disabled or archived first.')}
          </p>
        )}
      </Modal>

      <Modal
        open={cloneSource !== null}
        title={t('Clone application')}
        onClose={() => setCloneSource(null)}
        footer={
          <>
            <Button onClick={() => setCloneSource(null)}>{t('Cancel')}</Button>
            <Button
              variant="primary"
              loading={busy === 'clone'}
              form="clone-app"
            >
              {t('Clone')}
            </Button>
          </>
        }
      >
        <form id="clone-app" className="flex flex-col gap-4" onSubmit={clone}>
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
