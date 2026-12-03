import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import {
  Bell, ChevronRight, ChevronsLeft, ChevronsRight, LogOut, Menu as MenuIcon, RotateCcw, Search, ShieldAlert, UserRound, Users,
} from 'lucide-react';
import { useSession, ROLE_LABEL } from './session';
import { useRows } from './hooks';
import { NAV, findNav, firstAllowed } from './nav';
import { CrumbProvider, useCrumbValue } from './crumbs';
import { ConfirmDialog, Empty, Menu, Tooltip, useToast } from '@/components/ui';
import { GlobalSearch } from './GlobalSearch';
import { useNotifications } from './notifications';

const COLLAPSE_KEY = 'orderwise.nav.collapsed';
const getCollapsed = () => { try { return localStorage.getItem(COLLAPSE_KEY) === '1'; } catch { return false; } };

export function Logo({ compact }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden className="shrink-0">
        <rect width="28" height="28" rx="7" fill="#C2572B" />
        <path d="M8 14a6 6 0 1 0 12 0a6 6 0 1 0 -12 0" fill="none" stroke="#fff" strokeWidth="2.4" />
        <path d="M14 8v12" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
      </svg>
      {!compact && (
        <div className="leading-tight">
          <div className="text-[14px] font-semibold tracking-[0.16em] text-white">ORDERWISE</div>
          <div className="text-[10.5px] text-brand-300">Sales & Order Management</div>
        </div>
      )}
    </div>
  );
}

export function initials(name?: string | null) {
  return (name ?? '?').split(' ').map((p) => p[0]).slice(0, 2).join('').toUpperCase();
}

function Sidebar({ collapsed, setCollapsed, mobileOpen, closeMobile }: { collapsed: boolean; setCollapsed: (c: boolean) => void; mobileOpen: boolean; closeMobile: () => void }) {
  const { can, rank, departments } = useSession();
  const { rows: pending } = useRows<any>('approvals', { columns: 'id,required_role', filters: [['status', 'eq', 'pending']] }, can('approvals.view'));
  const { rows: openEsc } = useRows<any>('escalations', { columns: 'id,status,to_department', filters: [['status', 'in', ['sent', 'acknowledged', 'in_progress']]] }, can('escalations.view'));
  const badges = {
    approvals: can('approvals.approve') ? pending.filter((a) => rank >= ({ sales_manager: 2, head_of_sales: 3 } as Record<string, number>)[a.required_role]).length : 0,
    escalations: departments.length ? openEsc.filter((e) => e.status === 'sent' && departments.includes(e.to_department)).length : openEsc.length,
  };
  const isDept = departments.length > 0 && !can('escalations.create');
  const narrow = collapsed && !mobileOpen;
  return (
    <aside className={clsx('fixed inset-y-0 left-0 z-40 flex flex-col bg-brand text-brand-200 transition-[width,transform] duration-200 lg:static lg:translate-x-0',
      narrow ? 'w-[64px]' : 'w-[236px]', mobileOpen ? 'translate-x-0' : '-translate-x-full max-lg:invisible')}>
      <div className={clsx('flex h-14 shrink-0 items-center border-b border-white/[0.06]', narrow ? 'justify-center px-0' : 'px-4')}>
        <Link to="/" className="no-underline hover:no-underline" aria-label="ORDERWISE home"><Logo compact={narrow} /></Link>
      </div>
      <nav className="flex-1 overflow-y-auto overflow-x-hidden px-2.5 py-3" aria-label="Main navigation">
        {NAV.map((g) => {
          const items = g.items.filter((i) => can(i.perm));
          if (!items.length) return null;
          return (
            <div key={g.group} className="mb-4">
              {narrow ? <div className="mx-auto mb-1.5 h-px w-6 bg-white/10" /> : <div className="px-2.5 pb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-brand-300/70">{g.group}</div>}
              {items.map((i) => {
                const label = i.to === '/escalations' && isDept ? 'Department inbox' : i.label;
                const badge = i.badge ? badges[i.badge] : 0;
                const link = (
                  <NavLink key={i.to} to={i.to} end={i.to === '/'} onClick={closeMobile}
                    className={({ isActive }) => clsx('relative mb-0.5 flex items-center gap-3 rounded-md text-[13px] font-medium no-underline transition-colors hover:no-underline',
                      narrow ? 'h-9 w-11 justify-center' : 'h-9 px-2.5',
                      isActive ? 'bg-white/[0.1] text-white before:absolute before:-left-2.5 before:top-1.5 before:h-6 before:w-[3px] before:rounded-r before:bg-ember' : 'text-brand-200 hover:bg-white/[0.06] hover:text-white')}>
                    <i.icon size={17} strokeWidth={1.8} className="shrink-0" />
                    {!narrow && <span className="flex-1 truncate">{label}</span>}
                    {badge > 0 && (narrow
                      ? <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-ember" aria-label={`${badge} pending`} />
                      : <span className="num rounded-full bg-ember px-1.5 text-[10.5px] leading-[18px] text-white">{badge}</span>)}
                  </NavLink>
                );
                return narrow ? <Tooltip key={i.to} content={`${label}${badge ? ` (${badge})` : ''}`}>{link}</Tooltip> : link;
              })}
            </div>
          );
        })}
      </nav>
      <button onClick={() => setCollapsed(!collapsed)} className="hidden h-11 shrink-0 items-center gap-2 border-t border-white/[0.06] px-4 text-[12px] text-brand-300 transition-colors hover:text-white lg:flex"
        aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}>
        {collapsed ? <ChevronsRight size={16} className="mx-auto" /> : <><ChevronsLeft size={16} />Collapse</>}
      </button>
    </aside>
  );
}

function Breadcrumb() {
  const loc = useLocation();
  const crumb = useCrumbValue();
  const hit = findNav(loc.pathname);
  if (!hit) return null;
  const isDetail = loc.pathname !== hit.item.to && hit.item.to !== '/';
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-[13px]">
      <span className="hidden text-mute md:inline">{hit.group}</span>
      <ChevronRight size={13} className="hidden shrink-0 text-mute-300 md:inline" />
      {isDetail ? <Link to={hit.item.to} className="truncate text-mute hover:text-ink">{hit.item.label}</Link> : <span className="truncate font-semibold text-ink">{hit.item.label}</span>}
      {isDetail && <><ChevronRight size={13} className="shrink-0 text-mute-300" /><span className="num truncate font-semibold text-ink">{crumb ?? '…'}</span></>}
    </nav>
  );
}

function Notifications() {
  const items = useNotifications();
  const nav = useNavigate();
  return (
    <Menu width="w-[360px]" trigger={(open) => (
      <button className={clsx('btn-icon relative', open && 'bg-canvas-200 text-ink')} aria-label={`Notifications${items.length ? ` (${items.length})` : ''}`}>
        <Bell size={17} />
        {items.length > 0 && <span className="num absolute -right-0.5 -top-0.5 min-w-[17px] rounded-full bg-ember px-1 text-[10px] font-semibold leading-[17px] text-white">{items.length > 99 ? '99+' : items.length}</span>}
      </button>
    )} items={items.length ? [{ header: 'Needs your attention' }, ...items.slice(0, 12).map((n) => ({ label: n.title, hint: n.detail, icon: n.icon, onClick: () => nav(n.to) }))]
      : [{ header: 'Notifications' }, { label: <span className="text-mute">You are all caught up.</span>, disabled: true }]} />
  );
}

function UserMenu({ onReset }: { onReset: () => void }) {
  const { user, users, signIn, signOut, mode, roleLabel, can } = useSession();
  const nav = useNavigate();
  const toast = useToast();
  return (
    <Menu width="w-72" trigger={(open) => (
      <button className={clsx('flex items-center gap-2.5 rounded-md py-1 pl-1 pr-2 transition-colors hover:bg-canvas-200', open && 'bg-canvas-200')} aria-label="Account menu">
        <span className="grid h-8 w-8 place-items-center rounded-full bg-brand text-[11.5px] font-semibold text-white">{initials(user?.full_name)}</span>
        <span className="hidden text-left leading-tight md:block">
          <span className="block text-[12.5px] font-semibold text-ink">{user?.full_name}</span>
          <span className="block text-[11px] text-mute">{roleLabel}</span>
        </span>
      </button>
    )} items={[
      { header: user?.email ?? '' },
      ...(mode === 'embedded' ? [
        'divider' as const, { header: 'Switch account' },
        ...users.filter((u) => u.id !== user?.id).map((u) => ({
          label: u.full_name, hint: u.roles.map((r) => ROLE_LABEL[r] ?? r).join(', '), icon: <UserRound size={14} />,
          onClick: async () => { await signIn(u.id); toast('info', `Signed in as ${u.full_name}`); nav('/'); },
        })),
      ] : []),
      'divider' as const,
      ...(mode === 'embedded' && can('users.manage') ? [{ label: 'Reset to initial data', icon: <RotateCcw size={14} />, onClick: onReset }] : []),
      { label: 'Sign out', icon: <LogOut size={14} />, onClick: async () => { await signOut(); nav('/'); } },
    ]} />
  );
}

export function Layout() {
  const { resetDemo } = useSession();
  const [collapsed, setCollapsedState] = useState(getCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const toast = useToast();
  const nav = useNavigate();
  const loc = useLocation();
  const setCollapsed = (c: boolean) => { setCollapsedState(c); try { localStorage.setItem(COLLAPSE_KEY, c ? '1' : '0'); } catch { /* ignore */ } };
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearchOpen(true); } };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  useEffect(() => setMobileOpen(false), [loc.pathname]);

  return (
    <CrumbProvider>
      <div className="flex h-full">
        <Sidebar collapsed={collapsed} setCollapsed={setCollapsed} mobileOpen={mobileOpen} closeMobile={() => setMobileOpen(false)} />
        {mobileOpen && <div className="fixed inset-0 z-30 bg-brand-950/40 lg:hidden" onClick={() => setMobileOpen(false)} />}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 shrink-0 items-center gap-3 border-b border-mute-200 bg-surface px-4 lg:px-6">
            <button className="btn-icon lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation"><MenuIcon size={18} /></button>
            <Breadcrumb />
            <div className="ml-auto flex items-center gap-1.5">
              <button onClick={() => setSearchOpen(true)} className="hidden h-8 w-[300px] items-center gap-2 rounded-md border border-mute-200 bg-canvas-50 px-2.5 text-[12.5px] text-mute transition-colors hover:border-mute-300 md:flex" aria-label="Search">
                <Search size={14} /><span className="flex-1 text-left">Search orders, buyers, quotations…</span>
                <kbd className="rounded border border-mute-200 bg-surface px-1.5 text-[10.5px] font-medium text-mute">Ctrl K</kbd>
              </button>
              <button className="btn-icon md:hidden" onClick={() => setSearchOpen(true)} aria-label="Search"><Search size={17} /></button>
              <Notifications />
              <div className="mx-1 h-6 w-px bg-mute-200" />
              <UserMenu onReset={() => setConfirmReset(true)} />
            </div>
          </header>
          <main className="min-w-0 flex-1 overflow-y-auto px-4 py-5 lg:px-6">
            <div className="mx-auto max-w-[1520px]"><Outlet /></div>
          </main>
        </div>
        <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} />
        <ConfirmDialog open={confirmReset} title="Reset to initial data?" danger confirmLabel={resetting ? 'Resetting…' : 'Reset database'} busy={resetting}
          message="All changes made in this browser (orders, approvals, escalations, users and audit entries) will be discarded and the database rebuilt to its initial state. This cannot be undone."
          onClose={() => setConfirmReset(false)}
          onConfirm={async () => { setResetting(true); await resetDemo(); setResetting(false); setConfirmReset(false); toast('ok', 'Database reset to its initial state'); nav('/'); }} />
      </div>
    </CrumbProvider>
  );
}

/** Page-level permission guard: the server enforces the same rules; this keeps users out of screens they cannot use. */
export function Guard({ perm, children }: { perm: string | string[]; children: ReactNode }) {
  const { can } = useSession();
  const list = Array.isArray(perm) ? perm : [perm];
  if (list.some((p) => can(p))) return <>{children}</>;
  return <NoAccess />;
}

export function NoAccess() {
  const { can, roleLabel } = useSession();
  return (
    <div className="panel mx-auto mt-10 max-w-lg">
      <Empty icon={<ShieldAlert size={18} />} action={<Link className="btn-primary no-underline hover:no-underline" to={firstAllowed(can)}>Go to my workspace</Link>}>
        <div className="mb-1 text-[15px] font-semibold text-ink">You don’t have access to this page</div>
        Your role ({roleLabel || 'none'}) does not include this permission. Ask a Sales Administrator if you need access.
      </Empty>
    </div>
  );
}

/** "/" shows the dashboard if permitted, otherwise the first workspace the role can open (e.g. Control tower for PPC). */
export function Landing({ children }: { children: ReactNode }) {
  const { can } = useSession();
  if (can('dashboard.view')) return <>{children}</>;
  const to = firstAllowed(can);
  return to === '/' ? <>{children}</> : <Navigate to={to} replace />;
}

export function RequireUser({ children }: { children: ReactNode }) {
  const { user } = useSession();
  return user ? <>{children}</> : <SignIn />;
}

function SignIn() {
  const { mode, users, signIn, signInWithPassword } = useSession();
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const grouped = useMemo(() => {
    const order = ['merchandiser', 'sales_manager', 'head_of_sales', 'admin', 'ppc_production', 'finance'];
    return [...users].sort((a, b) => order.indexOf(a.roles[0]) - order.indexOf(b.roles[0]) || a.full_name.localeCompare(b.full_name));
  }, [users]);
  return (
    <div className="grid min-h-full lg:grid-cols-[minmax(380px,0.9fr)_1.1fr]">
      <div className="relative hidden flex-col justify-between overflow-hidden bg-brand p-10 text-brand-200 lg:flex">
        <Logo />
        <div>
          <div className="max-w-md text-[26px] font-semibold leading-tight text-white">Every order, from enquiry to shipment, in one workspace.</div>
          <p className="mt-3 max-w-md text-[13.5px] leading-relaxed">Quotations, sales orders, feasibility, factory allocation and delivery risk for apparel export teams.</p>
        </div>
        <div className="text-[11.5px] text-brand-300">© ORDERWISE</div>
        <svg className="pointer-events-none absolute -bottom-24 -right-24 opacity-[0.07]" width="420" height="420" viewBox="0 0 28 28" aria-hidden>
          <path d="M8 14a6 6 0 1 0 12 0a6 6 0 1 0 -12 0" fill="none" stroke="#fff" strokeWidth="1.2" /><path d="M14 8v12" stroke="#fff" strokeWidth="1.2" />
        </svg>
      </div>
      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-md">
          <div className="mb-6 lg:hidden"><div className="inline-flex rounded-lg bg-brand p-2.5"><Logo /></div></div>
          <h1 className="text-[22px]">Sign in</h1>
          {mode === 'embedded' ? (
            <>
              <p className="mb-4 mt-1 text-[13px] text-mute">Choose an account. Each role sees its own workspace and permissions.</p>
              <div className="panel divide-y divide-mute-100 overflow-hidden">
                {grouped.map((u) => (
                  <button key={u.id} className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-canvas-50" onClick={() => signIn(u.id)}>
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-800 text-[12px] font-semibold text-white">{initials(u.full_name)}</span>
                    <span className="min-w-0 flex-1"><span className="block font-semibold">{u.full_name}</span><span className="block truncate text-[12px] text-mute">{u.title}</span></span>
                    <span className="rounded-full bg-canvas-200 px-2 py-0.5 text-[11px] font-medium text-ink-600">{u.roles.map((r) => ROLE_LABEL[r] ?? r).join(', ')}</span>
                  </button>
                ))}
              </div>
              <p className="mt-3 flex items-center gap-1.5 text-[12px] text-mute"><Users size={13} />Accounts are managed by the Sales Administrator under Users & roles.</p>
            </>
          ) : (
            <form className="mt-4 space-y-3" onSubmit={async (e) => { e.preventDefault(); setErr(''); try { await signInWithPassword(email, pw); } catch (x) { setErr((x as Error).message); } }}>
              <label className="block"><span className="label">Email</span><input className="input h-9" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
              <label className="block"><span className="label">Password</span><input className="input h-9" type="password" value={pw} onChange={(e) => setPw(e.target.value)} required /></label>
              {err && <div className="text-[12px] text-bad">{err}</div>}
              <button className="btn-primary h-9 w-full">Sign in</button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
