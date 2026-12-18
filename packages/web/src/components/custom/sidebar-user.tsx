import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Check,
  ChevronsUpDown,
  Languages,
  LogOut,
  Settings2,
  ShieldCheck,
  UsersRound,
} from 'lucide-react';
import { MeResponse } from '../../lib/types';
import { SUPPORTED_LANGUAGES } from '../../i18n';
import { Badge } from '../ui';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../ui/dropdown-menu';
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from '../ui/sidebar';
import { api } from '../../lib/api';
import { clearAuth, getAuth } from '../../lib/auth';

export function SidebarUser({ me }: { me: MeResponse | null }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();

  const name = me?.name ?? t('Console');
  const initials = name.slice(0, 2).toUpperCase();
  const current =
    SUPPORTED_LANGUAGES.find((language) =>
      i18n.language.startsWith(language.code),
    ) ?? SUPPORTED_LANGUAGES[0];

  const signOut = async () => {
    await api('/auth/sign-out', { method: 'POST', body: {} }).catch(
      () => undefined,
    );
    clearAuth();
    window.location.assign('/sign-in');
  };

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu modal>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              className="h-10 p-1 pe-2 data-[state=open]:bg-gray-4"
              tooltip={name}
            >
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent-9 text-xs font-bold text-on-accent">
                {initials}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-medium text-gray-12">
                  {name}
                </span>
                <span className="truncate text-xs text-gray-11">
                  {me === null
                    ? t('Checking…')
                    : me.authEnabled
                      ? me.roles.join(', ') || t('no roles')
                      : t('open access')}
                </span>
              </span>
              <ChevronsUpDown className="ms-auto text-gray-9" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side="top"
            align="start"
            sideOffset={8}
            className="w-(--radix-dropdown-menu-trigger-width) min-w-60 rounded-xl p-1.5"
          >
            <DropdownMenuLabel className="flex flex-col items-start gap-1.5 px-2 py-1.5 font-normal">
              <span className="text-sm font-medium text-gray-12">{name}</span>
              <Badge tone={me?.isAdmin ? 'accent' : 'default'}>
                {me?.kind ?? 'anonymous'}
              </Badge>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => navigate('/settings')}>
                <Settings2 />
                {t('Settings')}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => navigate('/recognizers')}>
                <ShieldCheck />
                {t('Recognizers')}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => navigate('/users')}>
                <UsersRound />
                {t('Users')}
              </DropdownMenuItem>
            </DropdownMenuGroup>
            {(me?.authEnabled || getAuth()) && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => signOut()}>
                  <LogOut />
                  {t('Sign out')}
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="flex items-center gap-2 px-2 py-1 text-xs text-gray-11">
              <Languages className="size-3.5" />
              {t('Language')}
            </DropdownMenuLabel>
            <DropdownMenuGroup>
              {SUPPORTED_LANGUAGES.map((language) => (
                <DropdownMenuItem
                  key={language.code}
                  onClick={() => void i18n.changeLanguage(language.code)}
                >
                  <span className="flex-1">{language.nativeLabel}</span>
                  {current.code === language.code && (
                    <Check className="size-4" />
                  )}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
