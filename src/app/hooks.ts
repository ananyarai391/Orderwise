import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { SelectOptions } from '@/db/types';
import { useToast } from '@/components/ui';
import { useSession } from './session';

/** Read rows from a table/view. Every write invalidates all queries, so every screen stays consistent. */
/** Shared empty result: a new [] per render would re-trigger effects that depend on rows while data is loading. */
const NO_ROWS: never[] = [];

export function useRows<T = Record<string, any>>(relation: string, opts?: SelectOptions, enabled = true) {
  const { db } = useSession();
  const q = useQuery({ queryKey: ['rows', relation, opts ?? null], queryFn: () => db.select<T>(relation, opts), enabled });
  return { rows: (q.data ?? NO_ROWS) as T[], loading: q.isLoading, error: q.error as Error | null, refetch: q.refetch };
}

export function useRow<T = Record<string, any>>(relation: string, id: string | undefined, key = 'id') {
  const r = useRows<T>(relation, { filters: [[key, 'eq', id]] }, !!id);
  return { row: r.rows[0] as T | undefined, loading: r.loading, error: r.error };
}

/** Async loader for computed data (decision engines). */
export function useComputed<T>(key: unknown[], fn: () => Promise<T>, enabled = true) {
  const q = useQuery({ queryKey: ['computed', ...key], queryFn: fn, enabled, staleTime: 0 });
  return { data: q.data as T | undefined, loading: q.isLoading || q.isFetching, error: q.error as Error | null, refetch: q.refetch };
}

/** Call a server-side business function with toast feedback and global cache invalidation. */
export function useAction() {
  const { db } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T = any,>(fn: string, payload: Record<string, unknown>, success?: string | ((r: T) => string)): Promise<T | undefined> => {
    setBusy(true);
    try {
      const r = await db.rpc<T>(fn, payload);
      await qc.invalidateQueries();
      if (success) toast('ok', typeof success === 'function' ? success(r) : success);
      return r;
    } catch (e) {
      toast('bad', (e as Error).message);
      return undefined;
    } finally {
      setBusy(false);
    }
  }, [db, qc, toast]);
  return { run, busy };
}
