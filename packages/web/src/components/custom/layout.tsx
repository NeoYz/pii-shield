import { useEffect, useState } from 'react';
import {
  Link,
  NavLink,
  Outlet,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isRtl } from '../../i18n';
import { SidebarUser } from './sidebar-user';
import { CommandPalette } from './command-palette';
import { ProjectSwitcher } from './project-switcher';
import { usePlatform } from '../../hooks/use-platform';
import { NAV_ITEMS, visibleNavItems } from '../../lib/navigation';
import { ChevronRight, Moon, Search, ShieldCheck, Sun } from 'lucide-react';
import { api, ApiError, getSettings } from '../../lib/api';
import { MeResponse } from '../../lib/types';
import { getTheme, toggleTheme } from '../../lib/theme';
import { cn } from '../../lib/utils';
import { Badge } from '../ui';
import { Button } from '../ui/button';
import { useApi } from '../../hooks/use-api';
import { AppListResponse } from '../../lib/types';
import { Separator } from '../ui/separator';
import { TooltipProvider } from '../ui/tooltip';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarRail,
  SidebarSeparator,
  useSidebar,
  SidebarTrigger,
} from '../ui/sidebar';

export default function Layout() {
  const { t, i18n } = useTranslation();
  const [online, setOnline] = useState<boolean | null>(null);
  const [unauthorized, setUnauthorized] = useState(false);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [theme, setTheme] = useState(getTheme());
  const [searchOpen, setSearchOpen] = useState(false);
  const { data: appsPage } = useApi<AppListResponse>('/apps?pageSize=100');
  const apps = appsPage?.items ?? [];
  const { data: platform } = usePlatform();
  const settings = getSettings();
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    document.documentElement.dir = isRtl(i18n.language) ? 'rtl' : 'ltr';
    document.documentElement.lang = i18n.language;
  }, [i18n.language]);

  useEffect(() => {
    let cancelled = false;

    const check = async () => {
      try {
        await api('/health');
        if (!cancelled) {
          setOnline(true);
          setUnauthorized(false);
        }
        const identity = await api<MeResponse>('/me');
        if (!cancelled) setMe(identity);
      } catch (cause) {
        if (cancelled) return;
        setMe(null);
        if (cause instanceof ApiError && cause.status === 401) {
          setOnline(true);
          setUnauthorized(true);
          navigate('/sign-in');
        } else {
          setOnline(false);
          setUnauthorized(false);
        }
      }
    };

    void check();
    const timer = window.setInterval(check, 20000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [navigate]);

  const isActive = (to: string, end?: boolean) =>
    end ? location.pathname === to : location.pathname.startsWith(to);

  const navItems = visibleNavItems(me);

  const activeLabel =
    NAV_ITEMS.find(({ to, end }) => isActive(to, end))?.label ?? 'Console';

  const statusLabel =
    online === null
      ? t('Checking…')
      : unauthorized
        ? t('Unauthorized')
        : online
          ? t('API online')
          : t('API offline');

  return (
    <SidebarProvider>
      <TooltipProvider delayDuration={300}>
        <Sidebar collapsible="icon" className="border-e-0">
          <SidebarBrand onSearch={() => setSearchOpen(true)} />

          <SidebarContent>
            <SidebarGroup>
              <SidebarGroupLabel>{t('Console')}</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {navItems.map(({ to, label, icon: Icon, end }) => (
                    <SidebarMenuItem key={to}>
                      <SidebarMenuButton
                        asChild
                        isActive={isActive(to, end)}
                        tooltip={t(label)}
                      >
                        <NavLink to={to} end={end}>
                          <Icon />
                          <span className="truncate whitespace-nowrap transition-opacity group-data-[collapsible=icon]:opacity-0">
                            {t(label)}
                          </span>
                        </NavLink>
                      </SidebarMenuButton>
                      {to === '/apps' && apps && apps.length > 0 && (
                        <SidebarMenuBadge>{apps.length}</SidebarMenuBadge>
                      )}
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
            <SidebarSeparator className="mx-2 my-1" />
          </SidebarContent>

          <SidebarFooter>
            <div className="flex items-center gap-2 px-2 text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">
              <span
                className={cn(
                  'size-2 shrink-0 rounded-full bg-gray-8',
                  unauthorized
                    ? 'bg-danger-9'
                    : online
                      ? 'bg-success-9'
                      : online === false
                        ? 'bg-danger-9'
                        : '',
                )}
              />
              <span>{statusLabel}</span>
            </div>
            <code className="truncate px-2 font-mono text-xs text-muted-foreground group-data-[collapsible=icon]:hidden">
              {settings.baseUrl}
            </code>
            {unauthorized && (
              <NavLink
                to="/settings"
                className="px-2 text-xs font-semibold text-primary hover:underline group-data-[collapsible=icon]:hidden"
              >
                {t('Add an API key or token')}
              </NavLink>
            )}
            <SidebarUser me={me} />
          </SidebarFooter>
          <SidebarRail />
        </Sidebar>

        <SidebarInset>
          <header className="flex h-12 shrink-0 items-center gap-2 border-b px-3">
            <SidebarTrigger className="-ms-1" />
            <Separator orientation="vertical" className="me-1 h-4" />
            <nav className="flex min-w-0 items-center gap-1.5 text-sm">
              <Link
                to="/"
                className="truncate text-gray-11 hover:text-gray-12 hover:no-underline"
              >
                {platform?.branding.websiteName ?? 'PII Shield'}
              </Link>
              <ChevronRight className="size-3.5 shrink-0 text-gray-9 rtl:rotate-180" />
              <span className="truncate font-medium">{t(activeLabel)}</span>
            </nav>
            <div className="ms-auto flex items-center gap-2">
              <Badge
                tone={unauthorized ? 'warning' : online ? 'success' : 'danger'}
                className="hidden sm:inline-flex"
              >
                {unauthorized
                  ? t('unauthorized')
                  : online
                    ? t('connected')
                    : t('disconnected')}
              </Badge>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('Toggle theme')}
                title={t('Toggle theme')}
                onClick={() => setTheme(toggleTheme())}
              >
                {theme === 'dark' ? (
                  <Sun className="size-4" />
                ) : (
                  <Moon className="size-4" />
                )}
              </Button>
            </div>
          </header>
          <main className="flex-1 p-4 md:p-6">
            <Outlet />
          </main>
        </SidebarInset>
        <CommandPalette open={searchOpen} onOpenChange={setSearchOpen} />
      </TooltipProvider>
    </SidebarProvider>
  );
}

function SidebarBrand({ onSearch }: { onSearch: () => void }) {
  const { t } = useTranslation();
  const { state, isMobile, toggleSidebar, setOpenMobile } = useSidebar();
  const { data: platform } = usePlatform();
  const collapsed = state === 'collapsed' && !isMobile;
  const branding = platform?.branding;
  const websiteName = branding?.websiteName ?? 'PII Shield';
  const logo = branding?.logoIconUrl ? (
    <img
      src={branding.logoIconUrl}
      alt=""
      className="size-4 shrink-0 object-contain"
    />
  ) : (
    <ShieldCheck className="size-4" />
  );

  return (
    <SidebarHeader className="gap-0 overflow-hidden">
      <SidebarMenu>
        <SidebarMenuItem>
          {collapsed ? (
            <SidebarMenuButton
              tooltip={websiteName}
              aria-label={websiteName}
              className="justify-center"
              onClick={toggleSidebar}
            >
              <span className="text-primary">{logo}</span>
            </SidebarMenuButton>
          ) : (
            <SidebarMenuButton asChild className="px-1.5 font-medium">
              <Link
                to="/"
                onClick={() => {
                  if (isMobile) setOpenMobile(false);
                }}
              >
                <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground">
                  {logo}
                </span>
                <span className="min-w-0 flex-1 truncate">{websiteName}</span>
              </Link>
            </SidebarMenuButton>
          )}
        </SidebarMenuItem>
      </SidebarMenu>
      <ProjectSwitcher />
      <SidebarMenu>
        <SidebarMenuItem>
          <SidebarMenuButton
            onClick={onSearch}
            tooltip={t('Search…')}
            className="text-gray-11"
          >
            <Search />
            <span className="truncate">{t('Search…')}</span>
            <kbd className="ms-auto rounded border border-gray-6 bg-gray-3 px-1.5 py-0.5 font-mono text-xs text-gray-11 group-data-[collapsible=icon]:hidden">
              ⌘K
            </kbd>
          </SidebarMenuButton>
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarHeader>
  );
}
