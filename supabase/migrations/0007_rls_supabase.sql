-- ORDERWISE 0007 — Supabase-only: auth linkage and row-level security.
-- NOT applied in embedded (PGlite) mode, which has no `auth` schema. Apply in Supabase after 0001–0006 and seed.sql, before 0008.

-- 1. In Supabase the signed-in user always comes from the JWT; ignore any session setting.
create or replace function app_user_id() returns uuid
language sql stable as $$ select auth.uid() $$;

-- 2. Create a profile for every new Supabase Auth user. No role is assigned: a new user has no permissions until a
--    Sales Administrator assigns a role on Users & roles (or via user_roles).
create or replace function handle_new_auth_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles(id, full_name, email) values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', new.email), new.email)
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function handle_new_auth_user();

-- 3. RLS: authenticated users can read everything in the Sales module; writes only through RPC functions
--    (which check roles). Functions run as SECURITY DEFINER so they can write while direct table writes are blocked.
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table %I enable row level security', t.tablename);
    execute format('drop policy if exists ow_read on %I', t.tablename);
    execute format('create policy ow_read on %I for select to authenticated using (true)', t.tablename);
  end loop;
end $$;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prorettype = 'jsonb'::regtype and p.pronargs = 1 and p.proargtypes[0] = 'jsonb'::regtype
  loop
    execute format('alter function %s security definer set search_path = public', f.sig);
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
