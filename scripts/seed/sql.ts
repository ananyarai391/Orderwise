/** Tiny SQL emitter for the seed generator. */
export class Raw {
  constructor(public sql: string) {}
}
export const raw = (s: string) => new Raw(s);
/** Date relative to the day the seed is loaded: current_date + n. */
export const d = (n: number) => raw(`(current_date + ${Math.round(n)})`);
/** Timestamp relative to load time: now() + n days (+ optional hours). */
export const ts = (nDays: number, hours = 0) => raw(`(now() + interval '${Math.round(nDays * 24 + hours)} hours')`);
export const weekOf = (n: number) => raw(`(date_trunc('week', current_date + ${Math.round(n)})::date)`);

export function lit(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (v instanceof Raw) return v.sql;
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (Array.isArray(v) && v.every((x) => typeof x === 'string') && (v as unknown[]).length && (v as any).__textArray) return `array[${v.map(lit).join(',')}]`;
  if (typeof v === 'object') return `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`;
  return `'${String(v).replace(/'/g, "''")}'`;
}

export function insert(table: string, rows: Record<string, unknown>[], chunk = 200): string {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const out: string[] = [];
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    out.push(`insert into ${table} (${cols.join(', ')}) values\n${part.map((r) => `  (${cols.map((c) => lit(r[c])).join(', ')})`).join(',\n')};`);
  }
  return out.join('\n') + '\n';
}

/** Deterministic PRNG + UUIDs so every load produces the same ids (tests rely on stable data). */
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: <T,>(arr: T[]) => arr[Math.floor(next() * arr.length)],
    chance: (p: number) => next() < p,
    uuid: () => {
      const h = Array.from({ length: 32 }, () => Math.floor(next() * 16).toString(16));
      h[12] = '4';
      h[16] = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
      const s = h.join('');
      return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
    },
  };
}
