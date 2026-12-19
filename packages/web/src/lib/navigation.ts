import {
  Activity,
  AppWindow,
  Braces,
  Cpu,
  CreditCard,
  Boxes,
  FlaskConical,
  LayoutDashboard,
  ScrollText,
  Settings,
  ShieldCheck,
  UsersRound,
  LucideIcon,
} from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  /** Minimum console role needed to see the entry. */
  requires?: 'admin' | 'platform-admin';
}

export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/apps', label: 'Applications', icon: AppWindow },
  { to: '/playground', label: 'Playground', icon: FlaskConical },
  { to: '/recognizers', label: 'Recognizers', icon: Braces },
  { to: '/policies', label: 'Policies', icon: ShieldCheck },
  { to: '/detector-health', label: 'Detector health', icon: Activity },
  { to: '/finetune', label: 'Fine-tuning', icon: Cpu },
  { to: '/billing', label: 'Billing', icon: CreditCard },
  { to: '/projects', label: 'Projects', icon: Boxes },
  { to: '/audit', label: 'Audit log', icon: ScrollText, requires: 'admin' },
  { to: '/users', label: 'Users', icon: UsersRound, requires: 'admin' },
  { to: '/settings', label: 'Settings', icon: Settings },
];

/**
 * Permission-aware navigation: admin-only entries are hidden until the
 * caller's identity is known (fail closed while loading).
 */
export function visibleNavItems(
  me: { isAdmin: boolean; isPlatformAdmin: boolean } | null,
): NavItem[] {
  return NAV_ITEMS.filter((item) => {
    if (!item.requires) return true;
    if (!me) return false;
    return item.requires === 'admin' ? me.isAdmin : me.isPlatformAdmin;
  });
}
