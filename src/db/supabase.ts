/**
 * Supabase mode: the same RPC functions and views, reached through PostgREST.
 * Requires migrations 0001–0007 and seed.sql applied to the project (see README).
 * NOTE: not exercised in this build's automated tests — no Supabase project was available.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { DbError, type Db, type SelectOptions } from './types';

export class SupabaseDb implements Db {
  readonly mode = 'supabase' as const;
  constructor(public client: SupabaseClient) {}

  static fromEnv(url: string, anonKey: string) {
    return new SupabaseDb(createClient(url, anonKey));
  }

  async rpc<T>(fn: string, payload: Record<string, unknown>): Promise<T> {
    const { data, error } = await this.client.rpc(fn, { p: payload });
    if (error) throw new DbError(error.message, error.details ?? undefined);
    return data as T;
  }

  async select<T>(relation: string, opts?: SelectOptions): Promise<T[]> {
    let q: any = this.client.from(relation).select(opts?.columns ?? '*');
    for (const [col, op, value] of opts?.filters ?? []) {
      if (op === 'in') q = q.in(col, value as unknown[]);
      else if (op === 'is') q = q.is(col, value);
      else q = q[op](col, value);
    }
    for (const [col, dir] of opts?.order ?? []) q = q.order(col, { ascending: dir === 'asc', nullsFirst: false });
    if (opts?.limit) q = q.limit(opts.limit);
    const { data, error } = await q;
    if (error) throw new DbError(error.message, error.details ?? undefined);
    return data as T[];
  }

  async setUser(): Promise<void> {
    // identity comes from the Supabase Auth session (JWT)
  }

  async reset(): Promise<void> {
    throw new DbError('Reset is only available in embedded demo mode. Re-run supabase/seed.sql on the project instead.');
  }
}
