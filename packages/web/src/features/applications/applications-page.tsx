import { FormEvent, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AppWindow,
  ChevronRight,
  Plus,
  RefreshCw,
  Search,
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
import { AppRecord } from '../../lib/types';

export default function AppsPage() {
  const { t } = useTranslation();
  const { data: apps, loading, error, reload } = useApi<AppRecord[]>('/apps');
  const { toast } = useToast();

  const [query, setQuery] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [appName, setAppName] = useState('');
  const [creating, setCreating] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<AppRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const filtered = useMemo(() => {
    if (!apps) return [];
    const term = query.trim().toLowerCase();
    if (!term) return apps;
    return apps.filter(
      (app) =>
        app.appName.toLowerCase().includes(term) ||
        app.appId.toLowerCase().includes(term),
    );
  }, [apps, query]);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (!appName.trim()) return;
    setCreating(true);
    try {
      await api<AppRecord>('/apps', {
        method: 'POST',
        body: { appName: appName.trim() },
      });
      toast(
        t('Application "{{name}}" registered', { name: appName.trim() }),
        'success',
      );
      setAppName('');
      setCreateOpen(false);
      reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setCreating(false);
    }
  };

  const remove = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await api(`/apps/${pendingDelete.appId}`, { method: 'DELETE' });
      toast(
        t('Application "{{name}}" deleted', { name: pendingDelete.appName }),
        'success',
      );
      setPendingDelete(null);
      reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t('Applications')}
        subtitle={t(
          'Consuming applications and their per-entity anonymization strategies.',
        )}
        actions={
          <>
            <Button icon={<RefreshCw className="size-4" />} onClick={reload}>
              {t('Refresh')}
            </Button>
            <Button
              variant="primary"
              icon={<Plus className="size-4" />}
              onClick={() => setCreateOpen(true)}
            >
              {t('Register application')}
            </Button>
          </>
        }
      />

      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-3 text-sm text-danger-11">
          {error}
        </div>
      )}

      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3.5">
          <div className="flex min-w-[220px] flex-1 items-center gap-2 rounded-md border border-border bg-background px-3 py-1.5 text-muted-foreground">
            <Search className="size-4" />
            <input
              className="flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
              placeholder={t('Search by name or app ID…')}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <Badge tone="default">
            {filtered.length} {t('apps')}
          </Badge>
        </div>

        {loading && !apps && <Spinner />}

        {apps && filtered.length === 0 && (
          <EmptyState
            icon={<AppWindow className="size-5" />}
            title={
              apps.length === 0 ? t('No applications yet') : t('No matches')
            }
            description={
              apps.length === 0
                ? t(
                    'Register your first application to give it its own PII strategy configuration.',
                  )
                : t('Try a different name or app ID.')
            }
            action={
              apps.length === 0 ? (
                <Button
                  variant="primary"
                  icon={<Plus className="size-4" />}
                  onClick={() => setCreateOpen(true)}
                >
                  {t('Register application')}
                </Button>
              ) : undefined
            }
          />
        )}

        {filtered.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('Application')}</TableHead>
                <TableHead>{t('App ID')}</TableHead>
                <TableHead>{t('Strategies')}</TableHead>
                <TableHead>{t('Allow-lists')}</TableHead>
                <TableHead>{t('Created')}</TableHead>
                <TableHead aria-label="Actions" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((app) => (
                <TableRow key={app.appId}>
                  <TableCell>
                    <Link
                      to={`/apps/${app.appId}`}
                      className="inline-flex items-center gap-2.5 font-semibold text-foreground hover:text-primary hover:no-underline"
                    >
                      <span className="inline-grid size-8 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-primary to-violet-500 text-sm font-bold text-white">
                        {app.appName.slice(0, 1).toUpperCase()}
                      </span>
                      <span>{app.appName}</span>
                    </Link>
                  </TableCell>
                  <TableCell>
                    <div className="inline-flex items-center gap-1">
                      <code className="font-mono text-xs text-muted-foreground">
                        {app.appId.slice(0, 8)}…
                      </code>
                      <CopyButton value={app.appId} label={t('Copy app ID')} />
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge tone="info">
                      <Tags className="size-3" />{' '}
                      {Object.keys(app.config).length}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {app.allowList.length} {t('terms')} ·{' '}
                    {app.entityTypeAllowList.length} {t('types')}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {new Date(app.createdAt).toLocaleDateString()}
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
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
      </Card>

      <Modal
        open={createOpen}
        title={t('Register application')}
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <Button onClick={() => setCreateOpen(false)}>{t('Cancel')}</Button>
            <Button variant="primary" loading={creating} form="create-app">
              {t('Register')}
            </Button>
          </>
        }
      >
        <form id="create-app" onSubmit={create} className="flex flex-col gap-4">
          <Field
            label={t('Application name')}
            hint={t('A human-readable name, e.g. “Customer Support Copilot”.')}
          >
            <Input
              autoFocus
              value={appName}
              onChange={(event) => setAppName(event.target.value)}
              placeholder={t('My application')}
            />
          </Field>
        </form>
      </Modal>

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
              loading={deleting}
              onClick={remove}
              icon={<Trash2 className="size-4" />}
            >
              {t('Delete')}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">
          Delete{' '}
          <strong className="text-foreground">{pendingDelete?.appName}</strong>?
          Its configuration and allow-lists are removed permanently. Existing
          anonymization sessions are kept until they expire.
        </p>
      </Modal>
    </div>
  );
}
