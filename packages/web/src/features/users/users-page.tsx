import { FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  KeyRound,
  Mail,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserRoundCheck,
  UserRoundX,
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
import { AuthUser, Invitation, MeResponse, UserRole } from '../../lib/types';

const ROLE_OPTIONS: UserRole[] = ['platform-admin', 'admin', 'user'];

const STATUS_TONE: Record<string, 'success' | 'warning' | 'default'> = {
  active: 'success',
  invited: 'warning',
  disabled: 'default',
};

const SELECT_CLASS =
  'h-8 rounded-md border border-gray-8 bg-field px-2 text-sm text-gray-12 outline-none focus-visible:ring-[1px] focus-visible:ring-gray-8/50';

export default function UsersPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const usersApi = useApi<AuthUser[]>('/users');
  const meApi = useApi<MeResponse>('/me');
  const invitationsApi = useApi<Invitation[]>('/invitations');
  const isPlatformAdmin = meApi.data?.isPlatformAdmin ?? false;
  const myUserId = meApi.data?.subject ?? null;

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({
    email: '',
    name: '',
    role: 'user' as UserRole,
  });
  const [creating, setCreating] = useState(false);
  const [temporary, setTemporary] = useState<{
    email: string;
    password: string;
  } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<AuthUser | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteForm, setInviteForm] = useState({
    email: '',
    role: 'user' as UserRole,
  });
  const [inviting, setInviting] = useState(false);
  const [revokingInvite, setRevokingInvite] = useState<string | null>(null);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setCreating(true);
    try {
      const result = await api<{
        user: AuthUser;
        temporaryPassword: string;
      }>('/users', {
        method: 'POST',
        body: {
          email: form.email.trim(),
          name: form.name.trim(),
          role: form.role,
        },
      });
      setCreateOpen(false);
      setForm({ email: '', name: '', role: 'user' });
      setTemporary({
        email: result.user.email,
        password: result.temporaryPassword,
      });
      toast(t('User created'), 'success');
      usersApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setCreating(false);
    }
  };

  const updateRole = async (user: AuthUser, role: UserRole) => {
    setBusy(user.id);
    try {
      await api(`/users/${user.id}/role`, { method: 'POST', body: { role } });
      toast(t('Role updated'), 'success');
      usersApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setBusy(null);
    }
  };

  const toggleStatus = async (user: AuthUser) => {
    setBusy(user.id);
    try {
      await api(`/users/${user.id}/status`, {
        method: 'POST',
        body: { status: user.status === 'disabled' ? 'active' : 'disabled' },
      });
      toast(t('Status updated'), 'success');
      usersApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!pendingDelete) return;
    setBusy(pendingDelete.id);
    try {
      await api(`/users/${pendingDelete.id}`, { method: 'DELETE' });
      toast(t('User deleted'), 'success');
      setPendingDelete(null);
      usersApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setBusy(null);
    }
  };

  const invite = async (event: FormEvent) => {
    event.preventDefault();
    setInviting(true);
    try {
      const result = await api<{ delivered: boolean }>('/invitations', {
        method: 'POST',
        body: { email: inviteForm.email.trim(), role: inviteForm.role },
      });
      toast(
        result.delivered
          ? t('Invitation sent')
          : t(
              'Invitation created - email delivery is not configured, the link was logged on the server.',
            ),
        'success',
      );
      setInviteOpen(false);
      setInviteForm({ email: '', role: 'user' });
      invitationsApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setInviting(false);
    }
  };

  const revokeInvite = async (invitation: Invitation) => {
    setRevokingInvite(invitation.id);
    try {
      await api(`/invitations/${invitation.id}`, { method: 'DELETE' });
      toast(t('Invitation revoked'), 'success');
      invitationsApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setRevokingInvite(null);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t('Users')}
        subtitle={t('Manage accounts, roles and access.')}
        actions={
          <>
            <Button
              icon={<RefreshCw className="size-4" />}
              onClick={usersApi.reload}
            >
              {t('Refresh')}
            </Button>
            {isPlatformAdmin && (
              <>
                <Button
                  icon={<Mail className="size-4" />}
                  onClick={() => setInviteOpen(true)}
                >
                  {t('Invite user')}
                </Button>
                <Button
                  variant="primary"
                  icon={<Plus className="size-4" />}
                  onClick={() => setCreateOpen(true)}
                >
                  {t('New user')}
                </Button>
              </>
            )}
          </>
        }
      />

      {usersApi.error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-3 text-sm text-danger-11">
          {usersApi.error}
        </div>
      )}

      <Card padded={false}>
        {usersApi.loading && !usersApi.data && <Spinner />}
        {usersApi.data && usersApi.data.length === 0 && (
          <EmptyState
            icon={<ShieldCheck className="size-5" />}
            title={t('No users yet')}
            description={t('Create the first account to sign in.')}
          />
        )}
        {usersApi.data && usersApi.data.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('User')}</TableHead>
                <TableHead>{t('Role')}</TableHead>
                <TableHead>{t('Status')}</TableHead>
                <TableHead>{t('Last login')}</TableHead>
                <TableHead aria-label="Actions" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {usersApi.data.map((user) => {
                const isSelf = myUserId === user.id;
                return (
                  <TableRow key={user.id}>
                    <TableCell>
                      <div className="flex items-center gap-2.5">
                        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent-9 text-xs font-bold text-on-accent">
                          {user.name.slice(0, 2).toUpperCase()}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium">
                            {user.name}
                            {isSelf && (
                              <span className="ms-2 text-xs text-gray-11">
                                ({t('you')})
                              </span>
                            )}
                          </div>
                          <div className="truncate text-xs text-gray-11">
                            {user.email}
                          </div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <select
                        className={SELECT_CLASS}
                        value={user.role}
                        disabled={!isPlatformAdmin || busy === user.id}
                        onChange={(event) =>
                          updateRole(user, event.target.value as UserRole)
                        }
                      >
                        {ROLE_OPTIONS.map((role) => (
                          <option key={role} value={role}>
                            {t(role)}
                          </option>
                        ))}
                      </select>
                    </TableCell>
                    <TableCell>
                      <Badge tone={STATUS_TONE[user.status] ?? 'default'}>
                        {t(user.status)}
                      </Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-gray-11">
                      {user.lastLoginAt
                        ? new Date(user.lastLoginAt).toLocaleString()
                        : t('Never')}
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          className="size-8 p-0"
                          title={
                            user.status === 'disabled'
                              ? t('Enable')
                              : t('Disable')
                          }
                          aria-label={
                            user.status === 'disabled'
                              ? t('Enable')
                              : t('Disable')
                          }
                          disabled={
                            !isPlatformAdmin || isSelf || busy === user.id
                          }
                          onClick={() => toggleStatus(user)}
                        >
                          {user.status === 'disabled' ? (
                            <UserRoundCheck className="size-4" />
                          ) : (
                            <UserRoundX className="size-4" />
                          )}
                        </Button>
                        <Button
                          variant="ghost"
                          className="size-8 p-0"
                          title={t('Delete user')}
                          aria-label={t('Delete user')}
                          disabled={
                            !isPlatformAdmin || isSelf || busy === user.id
                          }
                          onClick={() => setPendingDelete(user)}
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

      <Card title={t('Pending invitations')} padded={false}>
        {invitationsApi.data && invitationsApi.data.length === 0 && (
          <EmptyState
            icon={<Mail className="size-5" />}
            title={t('No pending invitations')}
            description={t(
              'Invite a user by email; the invitation link expires in 7 days.',
            )}
          />
        )}
        {invitationsApi.data && invitationsApi.data.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('Email')}</TableHead>
                <TableHead>{t('Role')}</TableHead>
                <TableHead>{t('Expires')}</TableHead>
                <TableHead aria-label="Actions" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {invitationsApi.data.map((invitation) => (
                <TableRow key={invitation.id}>
                  <TableCell className="text-sm">{invitation.email}</TableCell>
                  <TableCell>
                    <Badge tone="default">{t(invitation.role)}</Badge>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-gray-11">
                    {new Date(invitation.expiresAt * 1000).toLocaleString()}
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end">
                      <Button
                        variant="ghost"
                        className="size-8 p-0"
                        aria-label={t('Revoke')}
                        title={t('Revoke')}
                        loading={revokingInvite === invitation.id}
                        onClick={() => revokeInvite(invitation)}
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
      </Card>

      <Modal
        open={createOpen}
        title={t('New user')}
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <Button onClick={() => setCreateOpen(false)}>{t('Cancel')}</Button>
            <Button
              variant="primary"
              loading={creating}
              form="create-user-form"
            >
              {t('Create user')}
            </Button>
          </>
        }
      >
        <form
          id="create-user-form"
          className="flex flex-col gap-4"
          onSubmit={create}
        >
          <Field label={t('Email')}>
            <Input
              type="email"
              value={form.email}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  email: event.target.value,
                }))
              }
              placeholder="user@example.com"
              required
            />
          </Field>
          <Field label={t('Name')}>
            <Input
              value={form.name}
              onChange={(event) =>
                setForm((current) => ({ ...current, name: event.target.value }))
              }
              placeholder={t('Ada Lovelace')}
              required
            />
          </Field>
          <Field label={t('Role')}>
            <select
              className="h-9 w-full rounded-lg border border-gray-8 bg-field px-3 text-sm"
              value={form.role}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  role: event.target.value as UserRole,
                }))
              }
            >
              {ROLE_OPTIONS.map((role) => (
                <option key={role} value={role}>
                  {t(role)}
                </option>
              ))}
            </select>
          </Field>
        </form>
      </Modal>

      <Modal
        open={temporary !== null}
        title={t('Temporary password')}
        onClose={() => setTemporary(null)}
        footer={
          <Button onClick={() => setTemporary(null)}>{t('Close')}</Button>
        }
      >
        <div className="flex flex-col gap-3">
          <div className="flex items-start gap-2.5 rounded-lg border border-warning-8 bg-warning-3 px-3.5 py-3 text-sm text-warning-11">
            <KeyRound className="mt-0.5 size-4 shrink-0" />
            <span>
              {t(
                'Share this password with {{email}} - it is shown only once.',
                {
                  email: temporary?.email,
                },
              )}
            </span>
          </div>
          <div className="flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-2">
            <code className="flex-1 font-mono text-sm">
              {temporary?.password}
            </code>
            <CopyButton
              value={temporary?.password ?? ''}
              label={t('Copy password')}
            />
          </div>
        </div>
      </Modal>

      <Modal
        open={pendingDelete !== null}
        title={t('Delete user')}
        onClose={() => setPendingDelete(null)}
        footer={
          <>
            <Button onClick={() => setPendingDelete(null)}>
              {t('Cancel')}
            </Button>
            <Button
              variant="danger"
              icon={<Trash2 className="size-4" />}
              loading={busy === pendingDelete?.id}
              onClick={remove}
            >
              {t('Delete')}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">
          {t('Delete {{name}}? This cannot be undone.', {
            name: pendingDelete?.name,
          })}
        </p>
      </Modal>

      <Modal
        open={inviteOpen}
        title={t('Invite user')}
        onClose={() => setInviteOpen(false)}
        footer={
          <>
            <Button onClick={() => setInviteOpen(false)}>{t('Cancel')}</Button>
            <Button
              variant="primary"
              loading={inviting}
              form="invite-user-form"
            >
              {t('Send invitation')}
            </Button>
          </>
        }
      >
        <form
          id="invite-user-form"
          className="flex flex-col gap-4"
          onSubmit={invite}
        >
          <Field label={t('Email')}>
            <Input
              autoFocus
              type="email"
              value={inviteForm.email}
              onChange={(event) =>
                setInviteForm((current) => ({
                  ...current,
                  email: event.target.value,
                }))
              }
              placeholder="user@example.com"
              required
            />
          </Field>
          <Field label={t('Role')}>
            <select
              className="h-9 w-full rounded-lg border border-gray-8 bg-field px-3 text-sm"
              value={inviteForm.role}
              onChange={(event) =>
                setInviteForm((current) => ({
                  ...current,
                  role: event.target.value as UserRole,
                }))
              }
            >
              {ROLE_OPTIONS.map((role) => (
                <option key={role} value={role}>
                  {t(role)}
                </option>
              ))}
            </select>
          </Field>
        </form>
      </Modal>
    </div>
  );
}
