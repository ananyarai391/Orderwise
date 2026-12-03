import fs from 'node:fs';
import path from 'node:path';
import { PgliteDb } from '@/db/pglite';

const root = path.resolve(__dirname, '../..');
const read = (f: string) => fs.readFileSync(path.join(root, 'supabase/migrations', f), 'utf8');

/** Fresh in-memory database exactly as the app builds it: base migrations → seed → upgrades (0008+). Supabase-only 0007 excluded. */
export async function openTestDb() {
  const files = fs.readdirSync(path.join(root, 'supabase/migrations')).sort();
  const base = files.filter((f) => f < '0007').map(read);
  const upgrades = files.filter((f) => f >= '0008').map((f) => ({ name: f.replace('.sql', ''), sql: read(f) }));
  const seed = fs.readFileSync(path.join(root, 'supabase/seed.sql'), 'utf8');
  const db = await PgliteDb.open({ migrations: base, seed, version: 'test', upgrades });
  const users: Record<string, string> = {};
  for (const u of await db.raw<{ id: string; email: string }>('select id, email from profiles')) users[u.email.split('.')[0]] = u.id;
  return { db, users };
}
