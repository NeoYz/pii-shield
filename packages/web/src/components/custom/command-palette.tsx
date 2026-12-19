import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AppWindow, Languages, LogOut, Moon } from 'lucide-react';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from '../ui/command';
import { useApi } from '../../hooks/use-api';
import { AppListResponse, MeResponse } from '../../lib/types';
import { visibleNavItems } from '../../lib/navigation';
import { toggleTheme } from '../../lib/theme';
import { clearAuth, getAuth } from '../../lib/auth';
import { api } from '../../lib/api';

export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { data: appsPage } = useApi<AppListResponse>('/apps?pageSize=100');
  const apps = appsPage?.items ?? [];
  const meApi = useApi<MeResponse>('/me');

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        onOpenChange(!open);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onOpenChange]);

  const run = (action: () => void) => {
    action();
    onOpenChange(false);
  };

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange}>
      <CommandInput
        placeholder={t('Search pages, applications and actions…')}
      />
      <CommandList>
        <CommandEmpty>{t('No results found.')}</CommandEmpty>

        <CommandGroup heading={t('Navigation')}>
          {visibleNavItems(meApi.data).map(({ to, label, icon: Icon }) => (
            <CommandItem
              key={to}
              value={`${label} ${t(label)} ${to}`}
              onSelect={() => run(() => navigate(to))}
            >
              <Icon className="size-4 text-muted-foreground" />
              {t(label)}
            </CommandItem>
          ))}
        </CommandGroup>

        {apps && apps.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading={t('Applications')}>
              {apps.map((app) => (
                <CommandItem
                  key={app.appId}
                  value={`${app.appName} ${app.appId}`}
                  onSelect={() => run(() => navigate(`/apps/${app.appId}`))}
                >
                  <AppWindow className="size-4 text-muted-foreground" />
                  {app.appName}
                  <span className="ms-auto font-mono text-xs text-muted-foreground">
                    {app.appId.slice(0, 8)}
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          </>
        )}

        <CommandSeparator />
        <CommandGroup heading={t('Actions')}>
          <CommandItem
            value={`${t('Toggle theme')} theme dark light`}
            onSelect={() => run(() => toggleTheme())}
          >
            <Moon className="size-4 text-muted-foreground" />
            {t('Toggle theme')}
          </CommandItem>
          {getAuth() && (
            <CommandItem
              value={`${t('Sign out')} logout`}
              onSelect={() =>
                run(() => {
                  api('/auth/sign-out', { method: 'POST', body: {} }).catch(
                    () => undefined,
                  );
                  clearAuth();
                  navigate('/sign-in');
                })
              }
            >
              <LogOut className="size-4 text-muted-foreground" />
              {t('Sign out')}
            </CommandItem>
          )}
          <CommandItem
            value={`${t('Switch language')} language english persian فارسی`}
            onSelect={() =>
              run(
                () =>
                  void i18n.changeLanguage(
                    i18n.language.startsWith('fa') ? 'en' : 'fa',
                  ),
              )
            }
          >
            <Languages className="size-4 text-muted-foreground" />
            {i18n.language.startsWith('fa')
              ? t('Switch to English')
              : t('Switch to Persian')}
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
