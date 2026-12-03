// The SAME SQL files are deployed to Supabase and executed by the embedded PGlite database.
import m1 from '../../supabase/migrations/0001_reference.sql?raw';
import m2 from '../../supabase/migrations/0002_sales_core.sql?raw';
import m3 from '../../supabase/migrations/0003_decision.sql?raw';
import m4 from '../../supabase/migrations/0004_monitoring_integration.sql?raw';
import m5 from '../../supabase/migrations/0005_functions.sql?raw';
import m6 from '../../supabase/migrations/0006_views.sql?raw';
import seed from '../../supabase/seed.sql?raw';
import u8 from '../../supabase/migrations/0008_rbac.sql?raw';
import u9 from '../../supabase/migrations/0009_audit_view_role.sql?raw';

/** Base schema — built once together with the seed. Do not edit: changes here rebuild embedded databases. */
export const MIGRATIONS = [m1, m2, m3, m4, m5, m6];
export const SEED = seed;
/** Incremental upgrades applied after the seed (fresh builds) or on top of an existing database. */
export const UPGRADES = [{ name: '0008_rbac', sql: u8 }, { name: '0009_audit_view_role', sql: u9 }];

/** Identifies the base schema + seed; existing embedded databases with the same base keep their data. */
export const SCHEMA_VERSION = (() => {
  let h = 2166136261;
  for (const s of [...MIGRATIONS, SEED]) for (let i = 0; i < s.length; i += 7) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(16);
})();
