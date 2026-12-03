export type FilterOp = 'eq' | 'neq' | 'in' | 'gte' | 'lte' | 'gt' | 'lt' | 'ilike' | 'is';
export type Filter = [column: string, op: FilterOp, value: unknown];

export interface SelectOptions {
  columns?: string;
  filters?: Filter[];
  order?: [column: string, dir: 'asc' | 'desc'][];
  limit?: number;
}

export interface Db {
  readonly mode: 'embedded' | 'supabase';
  /** Call a server-side business function (all take one jsonb payload and return jsonb). */
  rpc<T = Record<string, unknown>>(fn: string, payload: Record<string, unknown>): Promise<T>;
  /** Read from a table or view with simple filters. */
  select<T = Record<string, unknown>>(relation: string, opts?: SelectOptions): Promise<T[]>;
  /** Embedded mode only: set the acting demo user for RLS-free role checks and audit. */
  setUser(userId: string | null): Promise<void>;
  /** Embedded mode only: rebuild the database from migrations + seed. */
  reset(): Promise<void>;
}

export class DbError extends Error {
  constructor(message: string, public detail?: string) {
    super(message);
  }
}

const IDENT = /^[a-z_][a-z0-9_]*$/;
export function assertIdent(name: string): string {
  if (!IDENT.test(name)) throw new DbError(`Invalid identifier: ${name}`);
  return name;
}
