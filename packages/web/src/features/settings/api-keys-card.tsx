import { FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { KeyRound, Plus, RefreshCw, Trash2 } from 'lucide-react';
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
import { ApiKeyRecord, ApiKeyRole } from '../../lib/types';

const ROLES: ApiKeyRole[] = ['user', 'admin', 'platform-admin'];

const ROLE_TONE: Record<ApiKeyRole, 'default' | 'info' | 'accent'> = {
  user: 'default',
  admin: 'info',
  'platform-admin': 'accent',
};

export function ApiKeysCard() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const keysApi = useApi<ApiKeyRecord[]>('/api-keys');

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ name: '', role: 'user' as ApiKeyRole });
  const [creating, setCreating] = useState(false);
  const [revealed, setRevealed] = useState<{
    name: string;
    key: string;
  } | null>(null);
  const [pendingRevoke, setPendingRevoke] = useState<ApiKeyRecord | null>(null);
  const [revoking, setRevoking] = useState(false);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setCreating(true);
    try {
      const result = await api<ApiKeyRecord & { key: string }>('/api-keys', {
        method: 'POST',
        body: { name: form.name.trim(), role: form.role },
      });
      setCreateOpen(false);
      setForm({ name: '', role: 'user' });
      setRevealed({ name: result.name, key: result.key });
      toast(t('API key created'), 'success');
      keysApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setCreating(false);
    }
  };

  const revoke = async () => {
    if (!pendingRevoke) return;
    setRevoking(true);
    try {
      await api(`/api-keys/${pendingRevoke.id}`, { method: 'DELETE' });
      toast(t('API key revoked'), 'success');
      setPendingRevoke(null);
      keysApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setRevoking(false);
    }
  };

  return (
    <Card
      title={t('API keys')}
      subtitle={t('Machine credentials for the API. Keys are stored hashed.')}
      actions={
        <>
          <Button
            icon={<RefreshCw className="size-4" />}
            onClick={keysApi.reload}
          >
            {t('Refresh')}
          </Button>
          <Button
            variant="primary"
            icon={<Plus className="size-4" />}
            onClick={() => setCreateOpen(true)}
          >
            {t('New API key')}
          </Button>
        </>
      }
      padded={false}
    >
      {keysApi.loading && !keysApi.data && <Spinner />}
      {keysApi.data && keysApi.data.length === 0 && (
        <EmptyState
          icon={<KeyRound className="size-5" />}
          title={t('No API keys yet')}
          description={t('Create a key for a service that calls the API.')}
        />
      )}
      {keysApi.data && keysApi.data.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>{t('Name')}</TableHead>
              <TableHead>{t('Prefix')}</TableHead>
              <TableHead>{t('Role')}</TableHead>
              <TableHead>{t('Last used')}</TableHead>
              <TableHead aria-label="Actions" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {keysApi.data.map((record) => (
              <TableRow key={record.id}>
                <TableCell>
                  <div className="text-sm font-medium">{record.name}</div>
                  <div className="text-xs text-gray-11">
                    {new Date(record.createdAt).toLocaleDateString()}
                  </div>
                </TableCell>
                <TableCell>
                  <code className="font-mono text-xs text-gray-11">
                    {record.prefix}…
                  </code>
                </TableCell>
                <TableCell>
                  <Badge tone={ROLE_TONE[record.role]}>{t(record.role)}</Badge>
                </TableCell>
                <TableCell className="text-xs text-gray-11">
                  {record.lastUsedAt
                    ? new Date(record.lastUsedAt).toLocaleString()
                    : t('Never')}
                </TableCell>
                <TableCell>
                  <div className="flex justify-end">
                    <Button
                      variant="ghost"
                      className="size-8 p-0"
                      aria-label={t('Revoke')}
                      title={t('Revoke')}
                      disabled={record.revokedAt !== null}
                      onClick={() => setPendingRevoke(record)}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <Modal
        open={createOpen}
        title={t('New API key')}
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <Button onClick={() => setCreateOpen(false)}>{t('Cancel')}</Button>
            <Button
              variant="primary"
              loading={creating}
              form="create-api-key-form"
            >
              {t('Create')}
            </Button>
          </>
        }
      >
        <form
          id="create-api-key-form"
          className="flex flex-col gap-4"
          onSubmit={create}
        >
          <Field label={t('Name')}>
            <Input
              autoFocus
              value={form.name}
              onChange={(event) =>
                setForm((current) => ({ ...current, name: event.target.value }))
              }
              placeholder="prod-backend"
              required
            />
          </Field>
          <Field label={t('Role')}>
            <select
              className="h-9 w-full rounded-lg border border-gray-8 bg-field px-3 text-sm text-gray-12 outline-none focus-visible:ring-[1px] focus-visible:ring-gray-8/50"
              value={form.role}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  role: event.target.value as ApiKeyRole,
                }))
              }
            >
              {ROLES.map((role) => (
                <option key={role} value={role}>
                  {t(role)}
                </option>
              ))}
            </select>
          </Field>
        </form>
      </Modal>

      <Modal
        open={revealed !== null}
        title={t('API key created')}
        onClose={() => setRevealed(null)}
        footer={<Button onClick={() => setRevealed(null)}>{t('Close')}</Button>}
      >
        <div className="flex flex-col gap-3">
          <div className="rounded-lg border border-warning-8 bg-warning-3 px-3.5 py-3 text-sm text-warning-11">
            {t('Store this key now - it is shown only once.')}
          </div>
          <div className="flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-2">
            <code className="flex-1 break-all font-mono text-xs">
              {revealed?.key}
            </code>
            <CopyButton value={revealed?.key ?? ''} label={t('Copy API key')} />
          </div>
        </div>
      </Modal>

      <Modal
        open={pendingRevoke !== null}
        title={t('Revoke API key')}
        onClose={() => setPendingRevoke(null)}
        footer={
          <>
            <Button onClick={() => setPendingRevoke(null)}>
              {t('Cancel')}
            </Button>
            <Button
              variant="danger"
              icon={<Trash2 className="size-4" />}
              loading={revoking}
              onClick={revoke}
            >
              {t('Revoke')}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">
          {t('Revoke {{name}}? Clients using it stop working immediately.', {
            name: pendingRevoke?.name,
          })}
        </p>
      </Modal>
    </Card>
  );
}
