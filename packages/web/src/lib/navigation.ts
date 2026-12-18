import {
  AppWindow,
  Braces,
  Cpu,
  CreditCard,
  Boxes,
  FlaskConical,
  LayoutDashboard,
  ScrollText,
  Settings,
  UsersRound,
  LucideIcon,
} from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/apps', label: 'Applications', icon: AppWindow },
  { to: '/playground', label: 'Playground', icon: FlaskConical },
  { to: '/recognizers', label: 'Recognizers', icon: Braces },
  { to: '/finetune', label: 'Fine-tuning', icon: Cpu },
  { to: '/billing', label: 'Billing', icon: CreditCard },
  { to: '/projects', label: 'Projects', icon: Boxes },
  { to: '/audit', label: 'Audit log', icon: ScrollText },
  { to: '/users', label: 'Users', icon: UsersRound },
  { to: '/settings', label: 'Settings', icon: Settings },
];
