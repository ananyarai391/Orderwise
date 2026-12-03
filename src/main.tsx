import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HashRouter } from 'react-router-dom';
import './styles.css';
import type { Db } from '@/db/types';
import { SessionProvider } from '@/app/session';
import { ToastProvider, Spinner } from '@/components/ui';
import { App } from '@/App';

const qc = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 0 } } });

async function openDb(onProgress: (m: string) => void): Promise<Db> {
  const mode = import.meta.env.VITE_DATA_MODE ?? 'embedded';
  if (mode === 'supabase') {
    const { SupabaseDb } = await import('@/db/supabase');
    return SupabaseDb.fromEnv(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY);
  }
  const [{ PgliteDb }, bundle] = await Promise.all([import('@/db/pglite'), import('@/db/sql-bundle')]);
  onProgress('Starting ORDERWISE');
  return PgliteDb.open({ dataDir: 'idb://orderwise', migrations: bundle.MIGRATIONS, seed: bundle.SEED, version: bundle.SCHEMA_VERSION, upgrades: bundle.UPGRADES, onProgress });
}

// One database per page: React StrictMode mounts effects twice in development, and two PGlite instances on the
// same IndexedDB store would each apply upgrades and diverge.
let dbPromise: Promise<Db> | null = null;
let progress: (m: string) => void = () => {};
const getDb = () => (dbPromise ??= openDb((m) => progress(m)));

function Boot() {
  const [db, setDb] = useState<Db | null>(null);
  const [msg, setMsg] = useState('Loading');
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    progress = setMsg;
    getDb().then(setDb).catch((e) => setErr(String(e?.message ?? e)));
  }, []);
  if (err) return <div className="p-8 text-bad">Database failed to start: {err}</div>;
  if (!db) return <div className="grid h-full place-items-center bg-canvas"><div className="flex flex-col items-center gap-3"><div className="text-[15px] font-semibold tracking-[0.18em] text-brand">ORDERWISE</div><Spinner label={`${msg}…`} /></div></div>;
  return (
    <SessionProvider db={db}>
      <App />
    </SessionProvider>
  );
}

// The embedded database is opened once per page. If the dev server re-executes this entry module in the same
// page (hot update of SQL/seed files), reload the page instead of mounting a second root.
const w = window as unknown as { __orderwiseBooted?: boolean };
if (w.__orderwiseBooted) window.location.reload();
w.__orderwiseBooted = true;

if (!document.getElementById('root')!.hasChildNodes()) ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <HashRouter>
          <Boot />
        </HashRouter>
      </ToastProvider>
    </QueryClientProvider>
  </React.StrictMode>,
);
