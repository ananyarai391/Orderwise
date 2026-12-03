/**
 * Embedded mode: real PostgreSQL (PGlite, WASM) in the browser, persisted to IndexedDB.
 * Runs exactly the migrations and seed that are deployed to Supabase.
 */
import { PGlite, types } from '@electric-sql/pglite';
import { assertIdent, DbError, type Db, type SelectOptions } from './types';

const PARSERS = {
  [types.NUMERIC]: (v: string) => (v === null ? null : Number(v)),
  [types.INT8]: (v: string) => (v === null ? null : Number(v)),
  [types.DATE]: (v: string) => v,
  [types.TIMESTAMPTZ]: (v: string) => (v ? v.replace(' ', 'T').replace(/\+00$/, 'Z') : v),
  [types.TIMESTAMP]: (v: string) => v,
};

export function buildWhere(opts: SelectOptions | undefined, params: unknown[]): string {
  const parts: string[] = [];
  for (const [col, op, value] of opts?.filters ?? []) {
    const c = assertIdent(col);
    if (op === 'in') {
      const arr = value as unknown[];
      if (!arr.length) { parts.push('false'); continue; }
      params.push(arr);
      parts.push(`${c}::text = any($${params.length}::text[])`);
      continue;
    }
    if (op === 'is') { parts.push(`${c} is ${value === null ? 'null' : value ? 'true' : 'false'}`); continue; }
    params.push(value);
    const sym = { eq: '=', neq: '<>', gte: '>=', lte: '<=', gt: '>', lt: '<', ilike: 'ilike' }[op];
    parts.push(`${c} ${sym} $${params.length}`);
  }
  return parts.length ? ` where ${parts.join(' and ')}` : '';
}

export class PgliteDb implements Db {
  readonly mode = 'embedded' as const;
  private constructor(private pg: PGlite, private bootstrap: () => Promise<void>) {}

  /**
   * Base schema + seed are built once (rebuilt only if they change). Later migrations ("upgrades", 0008+) are
   * applied incrementally and recorded, so data created in the app survives upgrades.
   * After start-up the session reads as the restricted role `ow_app`, so row-level security applies to every
   * select; business functions run as their owner and enforce permissions themselves.
   */
  static async open(opts: {
    dataDir?: string; migrations: string[]; seed: string; version: string;
    upgrades?: { name: string; sql: string }[]; onProgress?: (msg: string) => void;
  }): Promise<PgliteDb> {
    const pg = await PGlite.create({ dataDir: opts.dataDir, parsers: PARSERS as any });
    const applyUpgrades = async () => {
      for (const u of opts.upgrades ?? []) {
        const done = await pg.query(`select 1 from _orderwise_meta where key = $1`, [`upgrade:${u.name}`]);
        if (done.rows.length) continue;
        opts.onProgress?.('Updating database');
        await pg.exec(u.sql);
        await pg.query(`insert into _orderwise_meta values ($1, now()::text)`, [`upgrade:${u.name}`]);
      }
    };
    const bootstrap = async () => {
      await pg.exec('reset role');
      opts.onProgress?.('Creating schema');
      await pg.exec('drop schema if exists public cascade; create schema public;');
      for (const m of opts.migrations) await pg.exec(m);
      opts.onProgress?.('Loading data');
      await pg.exec(opts.seed);
      await pg.exec(`create table _orderwise_meta(key text primary key, value text); insert into _orderwise_meta values ('schema_version', '${opts.version}'), ('seeded_at', now()::text);`);
      await applyUpgrades();
      await PgliteDb.restrict(pg);
    };
    const db = new PgliteDb(pg, bootstrap);
    let current: string | null = null;
    try {
      const r = await pg.query<{ value: string }>(`select value from _orderwise_meta where key = 'schema_version'`);
      current = r.rows[0]?.value ?? null;
    } catch {
      current = null;
    }
    if (current !== opts.version) await bootstrap();
    else {
      await applyUpgrades();
      await PgliteDb.restrict(pg);
    }
    return db;
  }

  private static async restrict(pg: PGlite) {
    const r = await pg.query(`select 1 from pg_roles where rolname = 'ow_app'`);
    if (r.rows.length) await pg.exec('set role ow_app');
  }

  async rpc<T>(fn: string, payload: Record<string, unknown>): Promise<T> {
    try {
      const r = await this.pg.query<{ r: T }>(`select ${assertIdent(fn)}($1::jsonb) as r`, [JSON.stringify(payload)]);
      return r.rows[0].r;
    } catch (e) {
      throw toDbError(e);
    }
  }

  async select<T>(relation: string, opts?: SelectOptions): Promise<T[]> {
    const params: unknown[] = [];
    const cols = opts?.columns ? opts.columns.split(',').map((c) => assertIdent(c.trim())).join(', ') : '*';
    let sql = `select ${cols} from ${assertIdent(relation)}${buildWhere(opts, params)}`;
    if (opts?.order?.length) sql += ` order by ${opts.order.map(([c, d]) => `${assertIdent(c)} ${d === 'desc' ? 'desc nulls last' : 'asc nulls last'}`).join(', ')}`;
    if (opts?.limit) sql += ` limit ${Math.floor(opts.limit)}`;
    try {
      const r = await this.pg.query<T>(sql, params);
      return r.rows;
    } catch (e) {
      throw toDbError(e);
    }
  }

  async setUser(userId: string | null): Promise<void> {
    await this.pg.query(`select set_config('app.user_id', $1, false)`, [userId ?? '']);
  }

  async reset(): Promise<void> {
    await this.bootstrap();
  }

  /** Test/debug helper (not part of the Db interface): runs as the database owner, bypassing row-level security. */
  async raw<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    await this.pg.exec('reset role');
    try {
      return (await this.pg.query<T>(sql, params)).rows;
    } finally {
      await PgliteDb.restrict(this.pg);
    }
  }
}

function toDbError(e: unknown): DbError {
  const err = e as { message?: string; detail?: string };
  return new DbError(err.message ?? String(e), err.detail);
}
