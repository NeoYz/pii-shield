import { FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Boxes,
  Check,
  Plus,
  RefreshCw,
  Trash2,
  UserRoundPlus,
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
import { getActiveProjectId, setActiveProjectId } from '../../lib/project';
import { AuthUser, Project, ProjectMember, ProjectRole } from '../../lib/types';

const PROJECT_ROLES: ProjectRole[] = ['owner', 'admin', 'member'];

const SELECT_CLASS =
  'h-9 w-full rounded-lg border border-gray-8 bg-field px-3 text-sm text-gray-12 outline-none focus-visible:ring-[1px] focus-visible:ring-gray-8/50';

export default function ProjectsPage() {
  const { t } = useTranslation();
  const { toast } = useToast();

  const projectsApi = useApi<Project[]>('/projects');
  const usersApi = useApi<AuthUser[]>('/users');

  const projects = projectsApi.data ?? [];
  const activeId = getActiveProjectId();
  const active =
    projects.find((project) => project.id === activeId) ?? projects[0] ?? null;

  const membersApi = useApi<ProjectMember[]>(
    active ? `/projects/${active.id}/members` : null,
  );

  const [createOpen, setCreateOpen] = useState(false);
  const [projectName, setProjectName] = useState('');
  const [creating, setCreating] = useState(false);

  const [memberOpen, setMemberOpen] = useState(false);
  const [memberForm, setMemberForm] = useState<{
    userId: string;
    role: ProjectRole;
  }>({
    userId: '',
    role: 'member',
  });
  const [savingMember, setSavingMember] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);

  const selectProject = (projectId: string) => {
    setActiveProjectId(projectId);
    window.location.reload();
  };

  const createProject = async (event: FormEvent) => {
    event.preventDefault();
    if (!projectName.trim()) return;
    setCreating(true);
    try {
      const project = await api<Project>('/projects', {
        method: 'POST',
        body: { displayName: projectName.trim() },
      });
      setActiveProjectId(project.id);
      toast(t('Project created'), 'success');
      window.location.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
      setCreating(false);
    }
  };

  const addMember = async (event: FormEvent) => {
    event.preventDefault();
    if (!active || !memberForm.userId) return;
    setSavingMember(true);
    try {
      await api(`/projects/${active.id}/members`, {
        method: 'POST',
        body: memberForm,
      });
      toast(t('Member added'), 'success');
      setMemberOpen(false);
      setMemberForm({ userId: '', role: 'member' });
      membersApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setSavingMember(false);
    }
  };

  const removeMember = async (userId: string) => {
    if (!active) return;
    setRemoving(userId);
    try {
      await api(`/projects/${active.id}/members/${userId}`, {
        method: 'DELETE',
      });
      toast(t('Member removed'), 'success');
      membersApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setRemoving(null);
    }
  };

  const availableUsers = (usersApi.data ?? []).filter(
    (user) =>
      !(membersApi.data ?? []).some((member) => member.userId === user.id),
  );

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t('Projects')}
        subtitle={t(
          'Manage projects and their members. Every tenant has its own apps and recognizers.',
        )}
        actions={
          <>
            <Button
              icon={<RefreshCw className="size-4" />}
              onClick={projectsApi.reload}
            >
              {t('Refresh')}
            </Button>
            <Button
              variant="primary"
              icon={<Plus className="size-4" />}
              onClick={() => setCreateOpen(true)}
            >
              {t('New project')}
            </Button>
          </>
        }
      />

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <Card
          title={t('Projects')}
          subtitle={t('The active project scopes every API call.')}
        >
          {projectsApi.loading && !projectsApi.data && <Spinner />}
          {projects && projects.length === 0 && (
            <EmptyState
              icon={<Boxes className="size-5" />}
              title={t('No projects yet')}
              description={t(
                'Create a project to isolate apps, recognizers and usage.',
              )}
            />
          )}
          <ul className="flex flex-col gap-2">
            {projects.map((project) => {
              const isActive = active?.id === project.id;
              return (
                <li key={project.id}>
                  <button
                    type="button"
                    onClick={() => selectProject(project.id)}
                    className={`flex w-full items-center gap-3 rounded-lg border p-3 text-start transition-colors ${
                      isActive
                        ? 'border-accent-8 bg-accent-3 text-accent-11'
                        : 'border-border bg-gray-1 hover:border-gray-7'
                    }`}
                  >
                    <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-gray-3 text-gray-12">
                      <Boxes className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-gray-12">
                        {project.displayName}
                      </span>
                      <span className="block truncate font-mono text-[11px] text-gray-11">
                        {project.id}
                      </span>
                    </span>
                    {isActive && <Badge tone="info">{t('Active')}</Badge>}
                    {isActive && <Check className="size-4 shrink-0" />}
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>

        <Card
          title={t('Members')}
          subtitle={
            active
              ? t('Users with access to {{project}}.', {
                  project: active.displayName,
                })
              : ''
          }
          actions={
            active ? (
              <Button
                variant="primary"
                icon={<UserRoundPlus className="size-4" />}
                onClick={() => setMemberOpen(true)}
              >
                {t('Add member')}
              </Button>
            ) : undefined
          }
          padded={false}
        >
          {membersApi.loading && !membersApi.data && <Spinner />}
          {membersApi.data && membersApi.data.length === 0 && (
            <EmptyState
              icon={<UserRoundPlus className="size-5" />}
              title={t('No members yet')}
              description={t(
                'Platform admins can access every project without being a member.',
              )}
            />
          )}
          {membersApi.data && membersApi.data.length > 0 && (
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t('User')}</TableHead>
                  <TableHead>{t('Role')}</TableHead>
                  <TableHead>{t('Added')}</TableHead>
                  <TableHead aria-label="Actions" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {membersApi.data.map((member) => (
                  <TableRow key={member.userId}>
                    <TableCell>
                      <div className="text-sm font-medium">{member.name}</div>
                      <div className="text-xs text-gray-11">{member.email}</div>
                    </TableCell>
                    <TableCell>
                      <Badge
                        tone={member.role === 'owner' ? 'accent' : 'default'}
                      >
                        {t(member.role)}
                      </Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-gray-11">
                      {new Date(member.createdAt).toLocaleDateString()}
                    </TableCell>
                    <TableCell>
                      <div className="flex justify-end">
                        <Button
                          variant="ghost"
                          className="size-8 p-0"
                          aria-label={t('Remove member')}
                          title={t('Remove member')}
                          loading={removing === member.userId}
                          onClick={() => removeMember(member.userId)}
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
      </div>

      <Modal
        open={createOpen}
        title={t('New project')}
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <Button onClick={() => setCreateOpen(false)}>{t('Cancel')}</Button>
            <Button
              variant="primary"
              loading={creating}
              form="projects-create-form"
            >
              {t('Create')}
            </Button>
          </>
        }
      >
        <form
          id="projects-create-form"
          className="flex flex-col gap-4"
          onSubmit={createProject}
        >
          <Field label={t('Project name')}>
            <Input
              autoFocus
              value={projectName}
              onChange={(event) => setProjectName(event.target.value)}
              placeholder="Acme Corp"
            />
          </Field>
        </form>
      </Modal>

      <Modal
        open={memberOpen}
        title={t('Add member')}
        onClose={() => setMemberOpen(false)}
        footer={
          <>
            <Button onClick={() => setMemberOpen(false)}>{t('Cancel')}</Button>
            <Button variant="primary" loading={savingMember} form="member-form">
              {t('Add member')}
            </Button>
          </>
        }
      >
        <form
          id="member-form"
          className="flex flex-col gap-4"
          onSubmit={addMember}
        >
          <Field label={t('User')}>
            <select
              className={SELECT_CLASS}
              value={memberForm.userId}
              onChange={(event) =>
                setMemberForm((current) => ({
                  ...current,
                  userId: event.target.value,
                }))
              }
            >
              <option value="">{t('Select user')}</option>
              {availableUsers.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.name} ({user.email})
                </option>
              ))}
            </select>
          </Field>
          <Field label={t('Role')}>
            <select
              className={SELECT_CLASS}
              value={memberForm.role}
              onChange={(event) =>
                setMemberForm((current) => ({
                  ...current,
                  role: event.target.value as ProjectRole,
                }))
              }
            >
              {PROJECT_ROLES.map((role) => (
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
