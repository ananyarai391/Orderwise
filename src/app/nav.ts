import {
  Activity, BadgeCheck, BarChart3, Building2, ClipboardList, Factory, FileText, Gauge, Inbox, LayoutDashboard, MessagesSquare,
  RadioTower, ScrollText, SlidersHorizontal, UsersRound, type LucideIcon,
} from 'lucide-react';

export interface NavItem { to: string; label: string; icon: LucideIcon; perm: string; badge?: 'approvals' | 'escalations' }
export interface NavGroup { group: string; items: NavItem[] }

/** Role-based navigation: an item is shown only when the user holds its view permission. */
export const NAV: NavGroup[] = [
  { group: 'Sales workspace', items: [
    { to: '/', label: 'Dashboard', icon: LayoutDashboard, perm: 'dashboard.view' },
    { to: '/buyers', label: 'Buyers', icon: Building2, perm: 'buyers.view' },
    { to: '/enquiries', label: 'Enquiries', icon: Inbox, perm: 'enquiries.view' },
    { to: '/quotations', label: 'Quotations', icon: FileText, perm: 'quotations.view' },
    { to: '/orders', label: 'Sales orders', icon: ClipboardList, perm: 'orders.view' },
    { to: '/approvals', label: 'Approvals', icon: BadgeCheck, perm: 'approvals.view', badge: 'approvals' },
  ] },
  { group: 'Planning', items: [
    { to: '/feasibility', label: 'Feasibility', icon: Gauge, perm: 'feasibility.view' },
    { to: '/simulator', label: 'Change simulator', icon: SlidersHorizontal, perm: 'simulator.view' },
    { to: '/allocation', label: 'Factory allocation', icon: Factory, perm: 'allocation.view' },
  ] },
  { group: 'Monitoring', items: [
    { to: '/control-tower', label: 'Control tower', icon: RadioTower, perm: 'control_tower.view' },
    { to: '/escalations', label: 'Escalations', icon: MessagesSquare, perm: 'escalations.view', badge: 'escalations' },
  ] },
  { group: 'Insights', items: [
    { to: '/reports', label: 'Reports', icon: BarChart3, perm: 'reports.view' },
  ] },
  { group: 'Administration', items: [
    { to: '/admin/users', label: 'Users & roles', icon: UsersRound, perm: 'users.manage' },
    { to: '/admin/integration', label: 'Integration health', icon: Activity, perm: 'integrations.view' },
    { to: '/admin/audit', label: 'Audit log', icon: ScrollText, perm: 'audit.view' },
  ] },
];

export function findNav(pathname: string): { group: string; item: NavItem } | null {
  for (const g of NAV) for (const it of g.items) {
    if (it.to === '/' ? pathname === '/' : pathname === it.to || pathname.startsWith(`${it.to}/`)) return { group: g.group, item: it };
  }
  return null;
}

/** Landing page per role: dashboard, else the operational workspace (e.g. PPC → control tower), else the first permitted page. */
export function firstAllowed(can: (p: string) => boolean): string {
  const preferred: [string, string][] = [['dashboard.view', '/'], ['control_tower.view', '/control-tower'], ['escalations.view', '/escalations'], ['users.manage', '/admin/users']];
  for (const [perm, to] of preferred) if (can(perm)) return to;
  for (const g of NAV) for (const it of g.items) if (can(it.perm)) return it.to;
  return '/no-access';
}
