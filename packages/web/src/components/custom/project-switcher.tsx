import { FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Boxes, Check, ChevronsUpDown, Plus } from 'lucide-react';
import { Button, Field, Modal } from '../ui';
import { Input } from '../ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from '../ui/sidebar';
import { useApi } from '../../hooks/use-api';
import { useToast } from './toast';
import { api, errorMessage } from '../../lib/api';
import { getActiveProjectId, setActiveProjectId } from '../../lib/project';
import { Project } from '../../lib/types';

/**
 * Active-project switcher. The selected id is sent as `X-Project-Id` on every
 * API call, and the API scopes all tenant data to it.
 */
export function ProjectSwitcher() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { data: projects } = useApi<Project[]>('/projects');

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);

  const activeId = getActiveProjectId();
  const active =
    projects?.find((project) => project.id === activeId) ??
    projects?.[0] ??
    null;

  const select = (projectId: string) => {
    setActiveProjectId(projectId);
    window.location.reload();
  };

  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    try {
      const project = await api<Project>('/projects', {
        method: 'POST',
        body: { displayName: name.trim() },
      });
      setActiveProjectId(project.id);
      toast(t('Project created'), 'success');
      window.location.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
      setCreating(false);
    }
  };

  return (
    <>
      <SidebarMenu>
        <SidebarMenuItem>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <SidebarMenuButton
                size="sm"
                tooltip={active?.displayName ?? t('Project')}
                className="text-muted-foreground data-[state=open]:bg-gray-4"
              >
                <Boxes className="size-4" />
                <span className="truncate">
                  {active?.displayName ?? t('Project')}
                </span>
                <ChevronsUpDown className="ms-auto size-3.5" />
              </SidebarMenuButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              className="w-60 rounded-xl p-1.5"
            >
              <DropdownMenuLabel className="text-xs text-gray-11">
                {t('Switch project')}
              </DropdownMenuLabel>
              {(projects ?? []).map((project) => (
                <DropdownMenuItem
                  key={project.id}
                  onClick={() => select(project.id)}
                >
                  <span className="flex-1 truncate">{project.displayName}</span>
                  {project.id === active?.id && <Check className="size-4" />}
                </DropdownMenuItem>
              ))}
              {projects && projects.length === 0 && (
                <div className="px-2 py-1.5 text-xs text-gray-11">
                  {t('No projects yet')}
                </div>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setCreateOpen(true)}>
                <Plus className="size-4" />
                {t('New project')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </SidebarMenuItem>
      </SidebarMenu>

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
              form="create-project-form"
            >
              {t('Create')}
            </Button>
          </>
        }
      >
        <form
          id="create-project-form"
          className="flex flex-col gap-4"
          onSubmit={create}
        >
          <Field label={t('Project name')}>
            <Input
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Acme Corp"
            />
          </Field>
        </form>
      </Modal>
    </>
  );
}
