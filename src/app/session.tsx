import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Db } from '@/db/types';

export interface AppUser { id: string; full_name: string; email: string; title: string; roles: string[] }

export const ROLE_LABEL: Record<string, string> = {
  merchandiser: 'Sales Executive', sales_manager: 'Sales Manager', head_of_sales: 'Head of Sales', admin: 'Sales Administrator',
  ppc_production: 'PPC / Production', finance: 'Finance',
};
/** Departments a role answers for on the receiving side of escalations (mirrors user_departments() in SQL). */
const ROLE_DEPTS: Record<string, string[]> = { ppc_production: ['PPC', 'PROD', 'PROC', 'QA', 'WHL', 'INV'], finance: ['FIN'] };

interface Session {
  db: Db;
  mode: 'embedded' | 'supabase';
  user: AppUser | null;
  users: AppUser[];
  roleLabel: string;
  /** Effective permissions of the signed-in user (from the database; enforcement also happens server-side). */
  perms: Set<string>;
  can: (...perms: string[]) => boolean;
  departments: string[];
  signIn: (userId: string) => Promise<void>;
  signInWithPassword: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  resetDemo: () => Promise<void>;
  refreshPerms: () => Promise<void>;
  /** Sales transaction rights (kept for screens that gate many sales actions at once). */
  canWrite: boolean;
  hasRole: (...roles: string[]) => boolean;
  /** Approval authority: 1 executive, 2 sales manager, 3 head of sales. */
  rank: number;
}

const Ctx = createContext<Session | null>(null);
export const useSession = () => {
  const s = useContext(Ctx);
  if (!s) throw new Error('Session not ready');
  return s;
};

const STORAGE_KEY = 'orderwise.user';
const safeGet = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const safeSet = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* storage unavailable */ } };

async function loadUsers(db: Db): Promise<AppUser[]> {
  const [profiles, roles] = await Promise.all([
    db.select<any>('profiles', { filters: [['is_active', 'eq', true]], order: [['full_name', 'asc']] }),
    db.select<any>('user_roles'),
  ]);
  return profiles.map((p) => ({ id: p.id, full_name: p.full_name, email: p.email, title: p.title, roles: roles.filter((r) => r.user_id === p.id).map((r) => r.role_code) }));
}

async function loadPerms(db: Db): Promise<Set<string>> {
  const rows = await db.select<any>('v_my_permissions');
  return new Set(rows.map((r) => r.permission_code));
}

export function SessionProvider({ db, children }: { db: Db; children: ReactNode }) {
  const qc = useQueryClient();
  const [users, setUsers] = useState<AppUser[]>([]);
  const [user, setUser] = useState<AppUser | null>(null);
  const [perms, setPerms] = useState<Set<string>>(new Set());
  const [ready, setReady] = useState(false);

  useEffect(() => {
    (async () => {
      if (db.mode === 'supabase') {
        const client = (db as any).client;
        const { data } = await client.auth.getSession();
        const list = data.session ? await loadUsers(db) : [];
        setUsers(list);
        if (data.session) {
          setUser(list.find((u) => u.id === data.session.user.id) ?? null);
          setPerms(await loadPerms(db));
        }
      } else {
        const list = await loadUsers(db);
        setUsers(list);
        const saved = safeGet(STORAGE_KEY);
        const u = list.find((x) => x.id === saved) ?? null;
        await db.setUser(u?.id ?? null);
        setUser(u);
        if (u) setPerms(await loadPerms(db));
      }
      setReady(true);
    })();
  }, [db]);

  const signIn = useCallback(async (userId: string) => {
    const u = users.find((x) => x.id === userId) ?? null;
    await db.setUser(u?.id ?? null);
    safeSet(STORAGE_KEY, u?.id ?? null);
    setPerms(u ? await loadPerms(db) : new Set());
    setUser(u);
    qc.invalidateQueries();
  }, [db, users, qc]);

  const signInWithPassword = useCallback(async (email: string, password: string) => {
    const client = (db as any).client;
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw error;
    const list = await loadUsers(db);
    setUsers(list);
    setUser(list.find((u) => u.id === data.user.id) ?? null);
    setPerms(await loadPerms(db));
  }, [db]);

  const signOut = useCallback(async () => {
    if (db.mode === 'supabase') await (db as any).client.auth.signOut();
    await db.setUser(null);
    safeSet(STORAGE_KEY, null);
    setUser(null);
    setPerms(new Set());
    qc.clear();
  }, [db, qc]);

  const refreshPerms = useCallback(async () => {
    const list = await loadUsers(db);
    setUsers(list);
    if (user) {
      setUser(list.find((x) => x.id === user.id) ?? null);
      setPerms(await loadPerms(db));
    }
  }, [db, user]);

  const resetDemo = useCallback(async () => {
    await db.reset();
    const list = await loadUsers(db);
    setUsers(list);
    const u = list.find((x) => x.email === user?.email) ?? null;
    await db.setUser(u?.id ?? null);
    safeSet(STORAGE_KEY, u?.id ?? null);
    setUser(u);
    setPerms(u ? await loadPerms(db) : new Set());
    qc.clear();
  }, [db, user, qc]);

  const value = useMemo<Session>(() => {
    const roles = user?.roles ?? [];
    const rank = roles.includes('head_of_sales') ? 3 : roles.includes('sales_manager') ? 2 : roles.includes('merchandiser') ? 1 : 0;
    const can = (...p: string[]) => p.some((x) => perms.has(x));
    return {
      db, mode: db.mode, user, users, perms, can, rank,
      roleLabel: roles.map((r) => ROLE_LABEL[r] ?? r).join(', '),
      departments: [...new Set(roles.flatMap((r) => ROLE_DEPTS[r] ?? []))],
      signIn, signInWithPassword, signOut, resetDemo, refreshPerms,
      canWrite: can('orders.create', 'enquiries.create'),
      hasRole: (...r: string[]) => r.some((x) => roles.includes(x)),
    };
  }, [db, user, users, perms, signIn, signInWithPassword, signOut, resetDemo, refreshPerms]);

  if (!ready) return null;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
