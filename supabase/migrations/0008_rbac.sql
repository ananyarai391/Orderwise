-- ORDERWISE 0008 — Role-based access control.
--   * roles, permissions (page + action level) and a configurable role ↔ permission matrix
--   * action-level enforcement for every business RPC (rpc_permissions, checked centrally in set_context)
--   * record-level guards (assigned orders, own approvals, department escalations, production-only milestones)
--   * row-level security for reads (assigned orders for PPC, commercial data, audit, integration logs)
--   * audit trail records the user's role and cannot be edited or deleted
--   * department responses with expected resolution dates; finance credit/payment updates; user & role admin
-- Applied AFTER seed.sql on a fresh build, or as an upgrade to an existing database. Idempotent.

select set_config('app.seeding', 'on', false);

---------------------------------------------------------------------------
-- 1. Roles and demo accounts
---------------------------------------------------------------------------
insert into roles(code, name, description) values
  ('merchandiser',   'Sales Executive',     'Enquiries, quotations and sales orders for assigned buyers; submits for approval'),
  ('sales_manager',  'Sales Manager',       'Approves quotations, orders and amendments; overrides recommendations with a recorded reason; team reports'),
  ('head_of_sales',  'Head of Sales',       'Sales Manager with senior approval authority (high value, credit breaches, critical margins, cancellations)'),
  ('admin',          'Sales Administrator', 'Buyer and master records, users and roles, permissions and settings, audit log, integration health'),
  ('ppc_production', 'PPC / Production',    'Assigned orders, production escalations, revised completion estimates, risk resolution'),
  ('finance',        'Finance',             'Commercial order view, credit and payment status, finance escalations')
on conflict (code) do update set name = excluded.name, description = excluded.description;

-- Management (read-only) is retired: the director account becomes the Finance user.
update profiles set title = 'Finance Controller' where email = 'meera.iyer@orderwise.demo';
update user_roles set role_code = 'finance' where role_code = 'management'
  and not exists (select 1 from user_roles x where x.user_id = user_roles.user_id and x.role_code = 'finance');
delete from user_roles where role_code = 'management';
update approval_rules set required_role = 'sales_manager' where required_role = 'management';
delete from roles where code = 'management';

insert into profiles(full_name, email, title) values
  ('Anita Joshi', 'anita.joshi@orderwise.demo', 'PPC Planner'),
  ('Manoj Kumar', 'manoj.kumar@orderwise.demo', 'Production Manager')
on conflict (email) do nothing;
insert into user_roles(user_id, role_code)
select id, 'ppc_production' from profiles where email in ('anita.joshi@orderwise.demo', 'manoj.kumar@orderwise.demo')
on conflict do nothing;

-- Operational wording for seeded buyer notes
update buyers set notes = '' where notes = 'SAMPLE DATA — fictional buyer';

---------------------------------------------------------------------------
-- 2. Permissions
---------------------------------------------------------------------------
create table if not exists permissions (
  code     text primary key,
  resource text not null,
  action   text not null check (action in ('view','create','edit','delete','approve','reject','override','export','manage','respond')),
  label    text not null,
  sort     int  not null default 0
);

create table if not exists role_permissions (
  role_code       text not null references roles(code) on delete cascade,
  permission_code text not null references permissions(code) on delete cascade,
  primary key (role_code, permission_code)
);

-- Which permission each business function needs (checked centrally in set_context).
create table if not exists rpc_permissions (
  rpc_name        text primary key,
  permission_code text not null references permissions(code)
);

insert into permissions(code, resource, action, label, sort) values
  ('dashboard.view',          'Dashboard',        'view',     'View sales dashboard', 10),
  ('buyers.view',             'Buyers',           'view',     'View buyers', 20),
  ('buyers.create',           'Buyers',           'create',   'Create buyers', 21),
  ('buyers.edit',             'Buyers',           'edit',     'Edit buyer master records', 22),
  ('buyers.export',           'Buyers',           'export',   'Export buyer lists', 23),
  ('credit.view',             'Credit & payments','view',     'View credit, invoices and payments', 30),
  ('credit.edit',             'Credit & payments','edit',     'Update credit status and payments', 31),
  ('enquiries.view',          'Enquiries',        'view',     'View enquiries', 40),
  ('enquiries.create',        'Enquiries',        'create',   'Register and edit enquiries', 41),
  ('enquiries.edit',          'Enquiries',        'edit',     'Close or reopen enquiries', 42),
  ('enquiries.export',        'Enquiries',        'export',   'Export enquiries', 43),
  ('quotations.view',         'Quotations',       'view',     'View quotations and costing', 50),
  ('quotations.create',       'Quotations',       'create',   'Prepare costing and quotations', 51),
  ('quotations.edit',         'Quotations',       'edit',     'Send, record buyer response, negotiate', 52),
  ('quotations.export',       'Quotations',       'export',   'Export quotations', 53),
  ('orders.view',             'Sales orders',     'view',     'View orders (assigned only unless "all")', 60),
  ('orders.view_all',         'Sales orders',     'view',     'View all orders', 61),
  ('orders.view_commercial',  'Sales orders',     'view',     'See prices, values and margins', 62),
  ('orders.create',           'Sales orders',     'create',   'Register buyer POs and create orders', 63),
  ('orders.edit',             'Sales orders',     'edit',     'Edit, submit and amend assigned orders', 64),
  ('orders.edit_all',         'Sales orders',     'edit',     'Edit any order, hold and release', 65),
  ('orders.delete',           'Sales orders',     'delete',   'Delete draft orders', 66),
  ('orders.export',           'Sales orders',     'export',   'Export orders', 67),
  ('approvals.view',          'Approvals',        'view',     'View approval requests', 70),
  ('approvals.approve',       'Approvals',        'approve',  'Approve quotations, orders, amendments', 71),
  ('approvals.reject',        'Approvals',        'reject',   'Reject quotations, orders, amendments', 72),
  ('feasibility.view',        'Feasibility',      'view',     'View feasibility assessments', 80),
  ('feasibility.create',      'Feasibility',      'create',   'Run and save assessments', 81),
  ('feasibility.override',    'Feasibility',      'override', 'Decide against the recommendation (with reason)', 82),
  ('simulator.view',          'Change simulator', 'view',     'Use the change impact simulator', 90),
  ('allocation.view',         'Factory allocation','view',    'View factory comparison', 100),
  ('allocation.create',       'Factory allocation','create',  'Send allocation proposals to PPC', 101),
  ('allocation.override',     'Factory allocation','override','Override the recommended allocation (with reason)', 102),
  ('control_tower.view',      'Control tower',    'view',     'View order control tower', 110),
  ('milestones.edit',         'Control tower',    'edit',     'Update any milestone on assigned orders', 111),
  ('milestones.production',   'Control tower',    'edit',     'Update production milestones and completion estimates', 112),
  ('risks.create',            'Risks',            'create',   'Raise risks', 120),
  ('risks.resolve',           'Risks',            'edit',     'Add mitigations and close risks', 121),
  ('escalations.view',        'Escalations',      'view',     'View escalations for own department', 130),
  ('escalations.view_all',    'Escalations',      'view',     'View all escalations', 131),
  ('escalations.create',      'Escalations',      'create',   'Raise and message escalations', 132),
  ('escalations.respond',     'Escalations',      'respond',  'Acknowledge, respond and resolve as receiving department', 133),
  ('reports.view',            'Reports',          'view',     'View reports and buyer intelligence', 140),
  ('reports.export',          'Reports',          'export',   'Export reports', 141),
  ('audit.view',              'Audit log',        'view',     'View the audit log', 150),
  ('audit.export',            'Audit log',        'export',   'Export the audit log', 151),
  ('users.manage',            'Users & roles',    'manage',   'Manage user accounts, roles and permissions', 160),
  ('settings.edit',           'Settings',         'edit',     'Edit approval thresholds and planning settings', 161),
  ('integrations.view',       'Integration health','view',    'View integration health', 170),
  ('integrations.manage',     'Integration health','manage',  'Run synchronisation and manage integration', 171)
on conflict (code) do update set resource = excluded.resource, action = excluded.action, label = excluded.label, sort = excluded.sort;

-- Default matrix (only inserted when a role has no permissions yet, so admin edits survive re-runs)
do $$
declare
  sales text[] := array['dashboard.view','buyers.view','credit.view','enquiries.view','enquiries.create','enquiries.edit','enquiries.export',
    'quotations.view','quotations.create','quotations.edit','quotations.export','orders.view','orders.view_all','orders.view_commercial','orders.create',
    'orders.edit','orders.delete','orders.export','approvals.view','feasibility.view','feasibility.create','simulator.view','allocation.view',
    'allocation.create','control_tower.view','milestones.edit','risks.create','risks.resolve','escalations.view','escalations.view_all','escalations.create'];
  mgr text[] := sales || array['orders.edit_all','approvals.approve','approvals.reject','feasibility.override','allocation.override','reports.view','reports.export','buyers.export'];
  adm text[] := array['dashboard.view','buyers.view','buyers.create','buyers.edit','buyers.export','credit.view','enquiries.view','quotations.view',
    'orders.view','orders.view_all','orders.view_commercial','orders.export','approvals.view','audit.view','audit.export','users.manage','settings.edit',
    'integrations.view','integrations.manage'];
  ppc text[] := array['orders.view','control_tower.view','milestones.production','risks.resolve','escalations.view','escalations.respond'];
  fin text[] := array['dashboard.view','buyers.view','buyers.export','credit.view','credit.edit','orders.view','orders.view_all','orders.view_commercial',
    'orders.export','escalations.view','escalations.respond','reports.view','reports.export'];
  r record;
begin
  for r in select * from (values ('merchandiser', sales), ('sales_manager', mgr), ('head_of_sales', mgr), ('admin', adm), ('ppc_production', ppc), ('finance', fin)) v(code, perms) loop
    if not exists (select 1 from role_permissions where role_code = r.code) then
      insert into role_permissions(role_code, permission_code) select r.code, unnest(r.perms) on conflict do nothing;
    end if;
  end loop;
end $$;

insert into rpc_permissions(rpc_name, permission_code) values
  ('upsert_buyer','buyers.edit'), ('save_enquiry','enquiries.create'), ('set_enquiry_status','enquiries.edit'),
  ('save_costing_sheet','quotations.create'), ('create_quotation','quotations.create'), ('set_quotation_status','quotations.edit'),
  ('add_negotiation_event','quotations.edit'), ('convert_quotation_to_order','orders.create'), ('save_sales_order','orders.create'),
  ('submit_sales_order','orders.edit'), ('add_order_document','orders.edit'), ('request_amendment','orders.edit'),
  ('set_order_hold','orders.edit_all'), ('delete_draft_order','orders.delete'),
  ('save_feasibility_assessment','feasibility.create'), ('record_feasibility_decision','feasibility.create'),
  ('save_allocation','allocation.create'), ('raise_risk','risks.create'), ('update_risk','risks.resolve'),
  ('add_mitigation','risks.resolve'), ('complete_mitigation','risks.resolve'),
  ('raise_escalation','escalations.create'), ('send_escalation','escalations.create'), ('escalation_update','escalations.view'),
  ('mark_notification_read','escalations.view'), ('start_sync_run','integrations.manage'), ('finish_sync_run','integrations.manage'),
  ('update_buyer_credit','credit.edit'), ('update_payment_status','credit.edit'),
  ('admin_save_user','users.manage'), ('admin_set_role_permissions','users.manage'), ('admin_update_setting','settings.edit')
on conflict (rpc_name) do update set permission_code = excluded.permission_code;

---------------------------------------------------------------------------
-- 3. Permission helpers
---------------------------------------------------------------------------
create or replace function app_can(perm text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from user_roles ur
      join role_permissions rp on rp.role_code = ur.role_code
      join profiles p on p.id = ur.user_id and p.is_active
     where ur.user_id = app_user_id() and rp.permission_code = perm)
$$;

-- Departments a user answers for (receiving side of escalations)
create or replace function user_departments() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct d), '{}'::text[]) from (
    select unnest(case ur.role_code
                    when 'ppc_production' then array['PPC','PROD','PROC','QA','WHL','INV']
                    when 'finance' then array['FIN']
                    else array[]::text[] end) d
      from user_roles ur where ur.user_id = app_user_id()) x
$$;

create or replace function app_user_roles_label() returns text
language sql stable security definer set search_path = public as $$
  select string_agg(r.name, ', ' order by r.name) from user_roles ur join roles r on r.code = ur.role_code where ur.user_id = app_user_id()
$$;

-- Assigned = the user created the order or is the buyer's account manager
create or replace function is_order_assigned(oid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from sales_orders so join buyers b on b.id = so.buyer_id
                  where so.id = oid and (so.created_by = app_user_id() or b.account_manager_id = app_user_id()))
$$;

-- Record-level read access to an order (used by row-level security)
create or replace function can_view_order(oid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app_can('orders.view_all')
      or (app_can('orders.view') and (
            exists (select 1 from order_allocations a where a.sales_order_id = oid and a.status in ('confirmed','sent_to_ppc'))
         or exists (select 1 from escalations e where e.sales_order_id = oid and e.to_department = any(user_departments()))))
$$;

create or replace function app_in_context(names text[]) returns boolean
language sql stable as $$
  select exists (select 1 from unnest(names) n where coalesce(current_setting('app.context', true), '') like '%' || n || '%')
$$;

-- Guards apply to signed-in users; seeding and inbound integration events are system actions.
create or replace function guard_active() returns boolean
language sql stable as $$
  select coalesce(current_setting('app.seeding', true), '') <> 'on'
     and app_user_id() is not null
     and coalesce(current_setting('app.context', true), '') not like 'integration:%'
$$;

-- Only signed-in, active users may call business functions; WHAT they may do is checked in set_context.
create or replace function require_writer() returns void
language plpgsql stable as $$
begin
  if app_user_id() is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  if not exists (select 1 from profiles where id = app_user_id() and is_active) then
    raise exception 'Your account is inactive' using errcode = '42501';
  end if;
end $$;

-- Central action-level enforcement: every business function calls set_context('<function name>') first.
create or replace function set_context(ctx text) returns void
language plpgsql as $$
declare cur text := coalesce(current_setting('app.context', true), ''); perm text; lbl text;
begin
  if cur = '' and ctx like 'integration:%' and not app_can('integrations.manage') then
    raise exception 'Not permitted: only administrators can apply integration events' using errcode = '42501';
  end if;
  if cur not like 'integration:%' then
    select r.permission_code, p.label into perm, lbl from rpc_permissions r join permissions p on p.code = r.permission_code where r.rpc_name = ctx;
    if perm is not null and not app_can(perm) then
      raise exception 'Not permitted: your role does not allow "%"', lbl using errcode = '42501';
    end if;
  end if;
  if cur = '' then perform set_config('app.context', ctx, true);
  elsif cur not like '%' || ctx then perform set_config('app.context', cur || ' > ' || ctx, true);
  end if;
end $$;

---------------------------------------------------------------------------
-- 4. Record-level guards (enforced on the tables, whatever function writes them)
---------------------------------------------------------------------------
create or replace function trg_guard_order() returns trigger
language plpgsql as $$
declare oid uuid;
begin
  if not guard_active() then return coalesce(new, old); end if;
  if tg_table_name = 'sales_orders' then oid := coalesce(new.id, old.id); else oid := coalesce(new.sales_order_id, old.sales_order_id); end if;
  -- cascade from an already-authorised order deletion
  if tg_op = 'DELETE' and tg_table_name <> 'sales_orders' and not exists (select 1 from sales_orders where id = oid) then return old; end if;
  -- approvers apply approved changes (order confirmation, amendments, allocation overrides)
  if app_in_context(array['decide_approval']) and (app_can('approvals.approve') or app_can('approvals.reject')) then return coalesce(new, old); end if;
  if app_can('orders.edit_all') then return coalesce(new, old); end if;
  if tg_table_name = 'sales_orders' and tg_op = 'INSERT' then
    if app_can('orders.create') then return new; end if;
  elsif (app_can('orders.edit') or app_can('orders.create') or app_can('allocation.create')) and is_order_assigned(oid) then
    return coalesce(new, old);
  end if;
  raise exception 'Not permitted: you can only change orders assigned to you (created by you or for buyers you manage)' using errcode = '42501';
end $$;

do $$
declare t text;
begin
  foreach t in array array['sales_orders','sales_order_variants','order_specs','order_documents','order_amendments']
  loop
    execute format('drop trigger if exists %I on %I', 'guard_' || t, t);
    execute format('create trigger %I before insert or update or delete on %I for each row execute function trg_guard_order()', 'guard_' || t, t);
  end loop;
end $$;

create or replace function trg_guard_milestone() returns trigger
language plpgsql as $$
declare oid uuid := coalesce(new.sales_order_id, old.sales_order_id); code text := coalesce(new.milestone_code, old.milestone_code);
begin
  if not guard_active() then return coalesce(new, old); end if;
  if tg_op = 'DELETE' and not exists (select 1 from sales_orders where id = oid) then return old; end if;
  -- derived status refreshes are always allowed
  if tg_op = 'UPDATE' and (to_jsonb(new) - 'status' - 'updated_at') = (to_jsonb(old) - 'status' - 'updated_at') then return new; end if;
  if app_in_context(array['decide_approval','submit_sales_order','convert_quotation_to_order','save_sales_order','apply_amendment']) then return coalesce(new, old); end if;
  if app_can('milestones.edit') and (app_can('orders.edit_all') or is_order_assigned(oid)) then return coalesce(new, old); end if;
  if app_can('milestones.production') and can_view_order(oid) and code in ('production_start','production','quality_clearance','packing','dispatch_ready') then
    if tg_op = 'UPDATE' and new.actual_date is distinct from old.actual_date and code not in ('production_start','production') then
      raise exception 'Not permitted: PPC/Production can record actual dates only for production start and completion' using errcode = '42501';
    end if;
    return coalesce(new, old);
  end if;
  raise exception 'Not permitted: your role cannot update this milestone' using errcode = '42501';
end $$;
drop trigger if exists guard_order_milestones on order_milestones;
create trigger guard_order_milestones before insert or update or delete on order_milestones for each row execute function trg_guard_milestone();

create or replace function trg_guard_approval() returns trigger
language plpgsql as $$
declare uid uuid := app_user_id();
begin
  if not guard_active() then return new; end if;
  if old.status = 'pending' and new.status in ('approved','rejected') then
    if not app_can(case when new.status = 'approved' then 'approvals.approve' else 'approvals.reject' end) then
      raise exception 'Not permitted: your role cannot % approval requests', case when new.status = 'approved' then 'approve' else 'reject' end using errcode = '42501';
    end if;
    if old.requested_by = uid then raise exception 'You cannot decide your own approval request' using errcode = '42501'; end if;
    if new.entity_type = 'sales_order' and exists (select 1 from sales_orders where id = new.entity_id and created_by = uid) then
      raise exception 'You cannot approve or reject an order you created' using errcode = '42501';
    end if;
    if new.entity_type = 'quotation' and exists (select 1 from quotations where id = new.entity_id and created_by = uid) then
      raise exception 'You cannot approve or reject a quotation you prepared' using errcode = '42501';
    end if;
    if new.entity_type = 'amendment' and exists (select 1 from order_amendments where id = new.entity_id and requested_by = uid) then
      raise exception 'You cannot approve or reject an amendment you requested' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists guard_approvals on approvals;
create trigger guard_approvals before update on approvals for each row execute function trg_guard_approval();

create or replace function trg_guard_feasibility_decision() returns trigger
language plpgsql as $$
declare expected text;
begin
  if not guard_active() then return new; end if;
  if new.decision is not null and new.decision is distinct from old.decision then
    expected := case old.recommendation when 'accept' then 'accepted' when 'accept_with_conditions' then 'accepted_with_conditions' when 'reject' then 'rejected' else 'renegotiate' end;
    if new.decision <> expected and not app_can('feasibility.override') then
      raise exception 'Not permitted: deciding against the engine recommendation (%) requires a Sales Manager', replace(old.recommendation, '_', ' ') using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists guard_feasibility on feasibility_assessments;
create trigger guard_feasibility before update on feasibility_assessments for each row execute function trg_guard_feasibility_decision();

create or replace function trg_guard_escalation() returns trigger
language plpgsql as $$
declare is_dept boolean := new.to_department = any(user_departments());
begin
  if not guard_active() or tg_op = 'INSERT' then return new; end if;
  if new.status is distinct from old.status or new.expected_resolution_date is distinct from old.expected_resolution_date then
    if new.status = 'sent' and old.status = 'raised' then
      if not app_can('escalations.create') then raise exception 'Not permitted: only Sales can send escalations' using errcode = '42501'; end if;
    elsif old.status = 'resolved' and new.status = 'in_progress' then
      if not (app_can('escalations.create') or (is_dept and app_can('escalations.respond'))) then raise exception 'Not permitted to reopen this escalation' using errcode = '42501'; end if;
    elsif not (is_dept and app_can('escalations.respond')) then
      raise exception 'Not permitted: only the receiving department (%) can acknowledge, update or resolve this escalation', new.to_department using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists guard_escalations on escalations;
create trigger guard_escalations before update on escalations for each row execute function trg_guard_escalation();

create or replace function trg_guard_escalation_message() returns trigger
language plpgsql as $$
declare dept text;
begin
  if not guard_active() then return new; end if;
  select to_department into dept from escalations where id = new.escalation_id;
  if new.direction = 'dept_to_sales' and not (app_can('escalations.respond') and dept = any(user_departments())) then
    raise exception 'Not permitted: only % can respond to this escalation', dept using errcode = '42501';
  end if;
  if new.direction = 'sales_to_dept' and not app_can('escalations.create') then
    raise exception 'Not permitted: your role cannot message departments on behalf of Sales' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists guard_escalation_messages on escalation_messages;
create trigger guard_escalation_messages before insert on escalation_messages for each row execute function trg_guard_escalation_message();

---------------------------------------------------------------------------
-- 5. Audit trail: record the role; protect from editing and deletion
---------------------------------------------------------------------------
alter table audit_logs add column if not exists actor_role text;

create or replace function trg_audit() returns trigger
language plpgsql as $$
declare oldj jsonb; newj jsonb; changed text[]; uid uuid;
begin
  if current_setting('app.seeding', true) = 'on' then return coalesce(new, old); end if;
  uid := app_user_id();
  if tg_op = 'UPDATE' then
    oldj := to_jsonb(old); newj := to_jsonb(new);
    select array_agg(n.key order by n.key) into changed from jsonb_each(newj) n where n.value is distinct from oldj -> n.key and n.key <> 'updated_at';
    if changed is null then return new; end if;
  elsif tg_op = 'INSERT' then newj := to_jsonb(new);
  else oldj := to_jsonb(old);
  end if;
  insert into audit_logs(table_name, row_id, action, changed_fields, old_data, new_data, actor_id, actor_name, actor_role, context)
  values (tg_table_name, coalesce(newj ->> 'id', oldj ->> 'id', newj ->> 'user_id', oldj ->> 'user_id', newj ->> 'role_code', oldj ->> 'role_code'),
          lower(tg_op), changed, oldj, newj, uid, (select full_name from profiles where id = uid), app_user_roles_label(),
          nullif(current_setting('app.context', true), ''));
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['buyer_credit_snapshots','payment_references','profiles','user_roles','role_permissions','research_parameters']
  loop
    execute format('drop trigger if exists %I on %I', 'audit_' || t, t);
    execute format('create trigger %I after insert or update or delete on %I for each row execute function trg_audit()', 'audit_' || t, t);
  end loop;
end $$;

create or replace function trg_protect_audit() returns trigger
language plpgsql as $$
begin
  if current_setting('app.seeding', true) = 'on' then return coalesce(new, old); end if;
  raise exception 'Audit records cannot be modified or deleted' using errcode = '42501';
end $$;
drop trigger if exists protect_audit_rows on audit_logs;
create trigger protect_audit_rows before update or delete on audit_logs for each row execute function trg_protect_audit();
drop trigger if exists protect_audit_truncate on audit_logs;
create trigger protect_audit_truncate before truncate on audit_logs for each statement execute function trg_protect_audit();

---------------------------------------------------------------------------
-- 6. Redefined functions
---------------------------------------------------------------------------
-- Allocation: a Sales Manager's override is applied immediately with the reason recorded;
-- other users' overrides go to a Sales Manager for approval.
create or replace function save_allocation(p jsonb) returns jsonb
language plpgsql as $$
declare oid uuid := (p ->> 'sales_order_id')::uuid; rid uuid; s jsonb; total int; picked int; is_override boolean; direct boolean; st text;
begin
  perform require_writer();
  perform set_context('save_allocation');
  select total_qty into total from sales_orders where id = oid and status in ('pending_approval','confirmed','in_production','on_hold');
  if total is null then raise exception 'Order must be pending approval, confirmed or in production to allocate'; end if;
  select coalesce(sum((x ->> 'quantity')::int), 0) into picked from jsonb_array_elements(p -> 'selected') x;
  if picked <> total then raise exception 'Allocated quantity % must equal order quantity %', picked, total; end if;
  is_override := (select coalesce(jsonb_agg(x order by x ->> 'factory_id'), '[]') from (select jsonb_build_object('factory_id', y ->> 'factory_id', 'quantity', (y ->> 'quantity')::int) x from jsonb_array_elements(p -> 'selected') y) a)
                 is distinct from
                 (select coalesce(jsonb_agg(x order by x ->> 'factory_id'), '[]') from (select jsonb_build_object('factory_id', y ->> 'factory_id', 'quantity', (y ->> 'quantity')::int) x from jsonb_array_elements(p -> 'recommended') y) a);
  if is_override and coalesce(trim(p ->> 'override_reason'), '') = '' then raise exception 'Override reason is required when departing from the recommendation'; end if;
  direct := is_override and app_can('allocation.override');
  update order_allocations set status = 'superseded' where sales_order_id = oid and status in ('proposed','pending_approval','confirmed','sent_to_ppc');
  update approvals set status = 'withdrawn' where entity_type = 'allocation' and status = 'pending'
     and entity_id in (select id from allocation_runs where sales_order_id = oid);
  insert into allocation_runs(sales_order_id, weights, result, recommended, created_by)
  values (oid, p -> 'weights', p -> 'result', p -> 'recommended', app_user_id()) returning id into rid;
  st := case when is_override and not direct then 'pending_approval' else 'confirmed' end;
  for s in select * from jsonb_array_elements(p -> 'selected') loop
    insert into order_allocations(sales_order_id, allocation_run_id, factory_id, quantity, sah, est_cost_usd, score, score_breakdown, is_recommended, status, override_reason, created_by)
    values (oid, rid, (s ->> 'factory_id')::uuid, (s ->> 'quantity')::int, (s ->> 'sah')::numeric, coalesce((s ->> 'est_cost_usd')::numeric, 0),
            nullif(s ->> 'score', '')::numeric, coalesce(s -> 'score_breakdown', '{}'), not is_override, st, nullif(p ->> 'override_reason', ''), app_user_id());
  end loop;
  if is_override and not direct then
    perform add_approval('allocation', rid, 'AL_OVERRIDE', format('%s: allocation override — %s', (select order_no from sales_orders where id = oid), p ->> 'override_reason'));
  else
    perform confirm_allocation_run(rid);
    st := 'sent_to_ppc';
  end if;
  return jsonb_build_object('run_id', rid, 'status', st, 'override', is_override, 'applied_directly', direct);
end $$;

-- Escalations: the side (Sales or receiving department) is derived from the user's role, not trusted from the client.
-- The receiving department can set/revise the expected resolution date.
create or replace function escalation_update(p jsonb) returns jsonb
language plpgsql as $$
declare e escalations; st text := nullif(p ->> 'status', ''); as_dept boolean; order_rank int; new_rank int; evid uuid;
        new_date date := nullif(p ->> 'expected_resolution_date', '')::date; body text := nullif(trim(coalesce(p ->> 'body', '')), '');
begin
  perform require_writer();
  perform set_context('escalation_update');
  select * into e from escalations where id = (p ->> 'id')::uuid for update;
  if e.id is null then raise exception 'Escalation not found'; end if;
  as_dept := e.to_department = any(user_departments()) and app_can('escalations.respond');
  if not as_dept and not app_can('escalations.create') then
    raise exception 'Not permitted: you are neither Sales nor the receiving department (%)', e.to_department using errcode = '42501';
  end if;
  if st is null and body is null and new_date is null then raise exception 'Message, status change or expected date is required'; end if;
  if new_date is not null and new_date < current_date then raise exception 'Expected resolution date cannot be in the past'; end if;
  if st is not null then
    order_rank := array_position(array['raised','sent','acknowledged','in_progress','resolved'], e.status);
    new_rank := array_position(array['raised','sent','acknowledged','in_progress','resolved'], st);
    if new_rank is null then raise exception 'Invalid status %', st; end if;
    if e.status = 'raised' then raise exception 'Send the escalation before updating it'; end if;
    if not (st = 'in_progress' and e.status = 'resolved') and new_rank <= order_rank then
      raise exception 'Cannot move escalation from % to %', e.status, st;
    end if;
    if st = 'resolved' and body is null then raise exception 'A resolution note is required'; end if;
  end if;
  if as_dept then
    evid := gen_random_uuid();
    insert into integration_events(id, source_code, direction, event_type, entity_type, entity_ref, source_reference, payload, occurred_at, sync_status, processed_at, is_simulated)
    values (evid, e.to_department, 'inbound', 'escalation.response', 'escalation', e.id::text,
            e.to_department || '-RESP-' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS'),
            jsonb_build_object('esc_no', e.esc_no, 'status', st, 'message', body, 'expected_resolution_date', new_date, 'author', app_user_name()), now(), 'applied', now(),
            coalesce((select is_simulated from integration_sources where code = e.to_department), true));
  end if;
  if st is not null or new_date is not null then
    update escalations set status = coalesce(st, status),
      expected_resolution_date = coalesce(new_date, expected_resolution_date),
      owner_name = case when as_dept and st = 'acknowledged' then coalesce(app_user_name() || ' (' || e.to_department || ')', owner_name) else owner_name end,
      acknowledged_at = case when st = 'acknowledged' then now() else acknowledged_at end,
      in_progress_at = case when st = 'in_progress' then coalesce(in_progress_at, now()) else in_progress_at end,
      resolved_at = case when st = 'resolved' then now() when st = 'in_progress' then null else resolved_at end,
      resolution_note = case when st = 'resolved' then body else resolution_note end
    where id = e.id;
  end if;
  insert into escalation_messages(escalation_id, direction, author_name, department_code, body, status_change, event_id)
  values (e.id, case when as_dept then 'dept_to_sales' else 'sales_to_dept' end, coalesce(app_user_name(), 'Sales'), e.to_department,
          concat_ws(E'\n', body, case when new_date is not null then 'Expected resolution: ' || to_char(new_date, 'DD Mon YYYY') end,
                    case when body is null and new_date is null then 'Status changed to ' || replace(st, '_', ' ') end), st, evid);
  if not as_dept and body is not null then
    perform emit_outbound(e.to_department, 'escalation.message', 'escalation', e.id, jsonb_build_object('esc_no', e.esc_no, 'message', body, 'status', st));
  end if;
  return jsonb_build_object('id', e.id, 'status', coalesce(st, e.status), 'side', case when as_dept then 'department' else 'sales' end);
end $$;

-- Functions that previously skipped the central permission check
create or replace function complete_mitigation(p jsonb) returns jsonb
language plpgsql as $$
begin
  perform require_writer();
  perform set_context('complete_mitigation');
  update risk_mitigations set status = 'done' where id = (p ->> 'id')::uuid;
  return jsonb_build_object('id', p ->> 'id');
end $$;

create or replace function start_sync_run(p jsonb) returns jsonb
language plpgsql as $$
declare rid uuid;
begin
  perform require_writer();
  perform set_context('start_sync_run');
  insert into sync_runs(source_code, triggered_by) values (p ->> 'source_code', app_user_id()) returning id into rid;
  return jsonb_build_object('id', rid);
end $$;

create or replace function finish_sync_run(p jsonb) returns jsonb
language plpgsql as $$
declare r sync_runs; n int; f int; st text;
begin
  perform require_writer();
  perform set_context('finish_sync_run');
  select * into r from sync_runs where id = (p ->> 'id')::uuid;
  select count(*), count(*) filter (where sync_status = 'failed') into n, f from integration_events where sync_run_id = r.id;
  st := case when n > 0 and f = n then 'failed' when f > 0 then 'partial' else 'ok' end;
  update sync_runs set finished_at = now(), events_count = n, failed_count = f, status = st where id = r.id;
  update integration_sources set last_sync_at = now(), last_status = st where code = r.source_code;
  return jsonb_build_object('id', r.id, 'status', st, 'events', n, 'failed', f);
end $$;

create or replace function mark_notification_read(p jsonb) returns jsonb
language plpgsql as $$
begin
  perform require_writer();
  perform set_context('mark_notification_read');
  update department_notifications set status = 'read'
   where id = (p ->> 'id')::uuid and (department_code = any(user_departments()) or app_can('integrations.manage') or app_can('escalations.view_all'));
  return jsonb_build_object('id', p ->> 'id');
end $$;

drop function if exists get_credit_exposure(jsonb);
create or replace function get_credit_exposure(p jsonb) returns jsonb
language plpgsql as $$
begin
  perform require_writer();
  perform set_context('get_credit_exposure');
  return credit_exposure((p ->> 'buyer_id')::uuid, coalesce((p ->> 'extra_usd')::numeric, 0), nullif(p ->> 'exclude_order_id', '')::uuid);
end $$;
insert into rpc_permissions(rpc_name, permission_code) values ('get_credit_exposure', 'credit.view') on conflict (rpc_name) do update set permission_code = excluded.permission_code;

---------------------------------------------------------------------------
-- 7. New functions: finance, draft deletion, administration
---------------------------------------------------------------------------
create or replace function update_buyer_credit(p jsonb) returns jsonb
language plpgsql as $$
declare b uuid := (p ->> 'buyer_id')::uuid; last buyer_credit_snapshots; sid uuid;
begin
  perform require_writer();
  perform set_context('update_buyer_credit');
  if coalesce(trim(p ->> 'note'), '') = '' then raise exception 'A note is required for credit changes'; end if;
  if (p ->> 'credit_status') not in ('ok','watch','hold') then raise exception 'Credit status must be OK, WATCH or HOLD'; end if;
  if coalesce((p ->> 'credit_limit_usd')::numeric, 0) < 0 then raise exception 'Credit limit cannot be negative'; end if;
  select * into last from buyer_credit_snapshots where buyer_id = b order by as_of desc limit 1;
  insert into buyer_credit_snapshots(buyer_id, credit_limit_usd, outstanding_usd, overdue_usd, avg_days_to_pay, credit_status, as_of)
  values (b, coalesce((p ->> 'credit_limit_usd')::numeric, last.credit_limit_usd, 0), coalesce(last.outstanding_usd, 0), coalesce(last.overdue_usd, 0),
          last.avg_days_to_pay, p ->> 'credit_status', now())
  returning id into sid;
  update buyers set status = case when p ->> 'credit_status' = 'hold' then 'on_hold' when status = 'on_hold' then 'active' else status end,
         notes = trim(notes || E'\n' || 'Finance ' || to_char(now(), 'DD Mon YYYY') || ': ' || (p ->> 'note'))
   where id = b;
  return jsonb_build_object('id', sid);
end $$;

create or replace function update_payment_status(p jsonb) returns jsonb
language plpgsql as $$
declare r payment_references; amt numeric := (p ->> 'paid_amount_usd')::numeric; pd date := (p ->> 'paid_date')::date;
begin
  perform require_writer();
  perform set_context('update_payment_status');
  select * into r from payment_references where id = (p ->> 'id')::uuid for update;
  if r.id is null then raise exception 'Invoice not found'; end if;
  if amt is null or amt <= 0 then raise exception 'Paid amount must be greater than zero'; end if;
  if pd is null or pd > current_date then raise exception 'Payment date cannot be in the future'; end if;
  if amt > r.amount_usd then raise exception 'Paid amount cannot exceed the invoice amount'; end if;
  update payment_references set paid_date = pd, paid_amount_usd = amt, status = case when amt >= amount_usd then 'paid' else 'partial' end where id = r.id;
  -- refresh the buyer's credit snapshot from open invoices
  insert into buyer_credit_snapshots(buyer_id, credit_limit_usd, outstanding_usd, overdue_usd, avg_days_to_pay, credit_status, as_of)
  select r.buyer_id, coalesce(c.credit_limit_usd, b.credit_limit_usd),
         (select coalesce(sum(amount_usd - paid_amount_usd), 0) from payment_references where buyer_id = r.buyer_id and status <> 'paid'),
         (select coalesce(sum(amount_usd - paid_amount_usd), 0) from payment_references where buyer_id = r.buyer_id and status <> 'paid' and due_date < current_date),
         c.avg_days_to_pay, coalesce(c.credit_status, 'ok'), now()
    from buyers b left join lateral (select * from buyer_credit_snapshots x where x.buyer_id = b.id order by as_of desc limit 1) c on true
   where b.id = r.buyer_id;
  return jsonb_build_object('id', r.id);
end $$;

create or replace function delete_draft_order(p jsonb) returns jsonb
language plpgsql as $$
declare so sales_orders;
begin
  perform require_writer();
  perform set_context('delete_draft_order');
  select * into so from sales_orders where id = (p ->> 'id')::uuid;
  if so.id is null then raise exception 'Order not found'; end if;
  if so.status <> 'draft' then raise exception 'Only draft orders can be deleted (status %)', so.status; end if;
  delete from sales_orders where id = so.id;
  return jsonb_build_object('deleted', so.order_no);
end $$;

create or replace function admin_save_user(p jsonb) returns jsonb
language plpgsql as $$
declare uid uuid := nullif(p ->> 'id', '')::uuid; roles_in text[] := array(select jsonb_array_elements_text(coalesce(p -> 'roles', '[]')));
begin
  perform require_writer();
  perform set_context('admin_save_user');
  if coalesce(trim(p ->> 'full_name'), '') = '' then raise exception 'Name is required'; end if;
  if coalesce(p ->> 'email', '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'A valid email is required'; end if;
  if array_length(roles_in, 1) is null then raise exception 'Assign at least one role'; end if;
  if exists (select 1 from unnest(roles_in) r where r not in (select code from roles)) then raise exception 'Unknown role'; end if;
  if uid = app_user_id() and (not coalesce((p ->> 'is_active')::boolean, true) or not ('admin' = any(roles_in))) then
    raise exception 'You cannot deactivate yourself or remove your own administrator role';
  end if;
  if uid is null then
    insert into profiles(full_name, email, title, is_active) values (p ->> 'full_name', lower(p ->> 'email'), coalesce(p ->> 'title', ''), coalesce((p ->> 'is_active')::boolean, true))
    returning id into uid;
  else
    update profiles set full_name = p ->> 'full_name', email = lower(p ->> 'email'), title = coalesce(p ->> 'title', title),
           is_active = coalesce((p ->> 'is_active')::boolean, is_active) where id = uid;
  end if;
  delete from user_roles where user_id = uid and role_code <> all(roles_in);
  insert into user_roles(user_id, role_code) select uid, r from unnest(roles_in) r on conflict do nothing;
  return jsonb_build_object('id', uid);
end $$;

create or replace function admin_set_role_permissions(p jsonb) returns jsonb
language plpgsql as $$
declare rc text := p ->> 'role_code'; perms text[] := array(select jsonb_array_elements_text(coalesce(p -> 'permissions', '[]')));
begin
  perform require_writer();
  perform set_context('admin_set_role_permissions');
  if not exists (select 1 from roles where code = rc) then raise exception 'Unknown role'; end if;
  if rc = 'admin' and not ('users.manage' = any(perms)) then raise exception 'The Sales Administrator role must keep "Manage user accounts, roles and permissions"'; end if;
  delete from role_permissions where role_code = rc and permission_code <> all(perms);
  insert into role_permissions(role_code, permission_code) select rc, x from unnest(perms) x where x in (select code from permissions) on conflict do nothing;
  return jsonb_build_object('role_code', rc, 'permissions', (select count(*) from role_permissions where role_code = rc));
end $$;

create or replace function admin_update_setting(p jsonb) returns jsonb
language plpgsql as $$
begin
  perform require_writer();
  perform set_context('admin_update_setting');
  if p ->> 'kind' = 'approval_rule' then
    update approval_rules set threshold = case when p ? 'threshold' then nullif(p ->> 'threshold', '')::numeric else threshold end,
           is_active = coalesce((p ->> 'is_active')::boolean, is_active)
     where code = p ->> 'code';
    if not found then raise exception 'Unknown approval rule'; end if;
    -- keep the decision engines' margin floors aligned with the approval rules
    if p ->> 'code' = 'Q_MARGIN_LOW' then update research_parameters set value = (p ->> 'threshold')::numeric where key = 'policy.margin_floor_pct'; end if;
    if p ->> 'code' = 'Q_MARGIN_CRIT' then update research_parameters set value = (p ->> 'threshold')::numeric where key = 'policy.margin_critical_pct'; end if;
  elsif p ->> 'kind' = 'parameter' then
    if (p ->> 'key') !~ '^(policy|costing)\.' then raise exception 'Only policy and costing settings can be edited'; end if;
    if (p ->> 'value')::numeric < 0 then raise exception 'Value cannot be negative'; end if;
    update research_parameters set value = (p ->> 'value')::numeric where key = p ->> 'key';
    if not found then raise exception 'Unknown setting'; end if;
  else
    raise exception 'Unknown setting kind';
  end if;
  return jsonb_build_object('ok', true);
end $$;

---------------------------------------------------------------------------
-- 8. Row-level security for reads (the app reads as a restricted role; business functions run as owner)
---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'ow_app') then
    begin
      create role ow_app nologin;
    exception when others then null;  -- managed platforms may not allow CREATE ROLE; Supabase uses "authenticated"
    end;
  end if;
  if exists (select 1 from pg_roles where rolname = 'ow_app') then
    execute 'grant usage on schema public to ow_app';
    execute 'grant select on all tables in schema public to ow_app';
  end if;
end $$;

-- Business functions run with the owner's rights (they enforce permissions themselves)
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prorettype = 'jsonb'::regtype and p.pronargs = 1 and p.proargtypes[0] = 'jsonb'::regtype
  loop
    execute format('alter function %s security definer set search_path = public', f.sig);
  end loop;
end $$;

do $$
declare t text; pol text;
begin
  -- order and child tables: record-level visibility
  foreach t in array array['sales_orders','sales_order_variants','order_specs','order_documents','order_amendments','order_milestones','risks',
                           'feasibility_assessments','order_allocations','allocation_runs']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists ow_read on %I', t);
    execute format('drop policy if exists ow_rbac_read on %I', t);
    pol := case when t = 'sales_orders' then 'can_view_order(id)' else 'can_view_order(sales_order_id)' end;
    execute format('create policy ow_rbac_read on %I for select using (%s)', t, pol);
  end loop;
  -- commercial pre-order data
  foreach t in array array['enquiries','enquiry_colours','enquiry_size_ratios','costing_sheets','costing_components','quotations','negotiation_events']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists ow_read on %I', t);
    execute format('drop policy if exists ow_rbac_read on %I', t);
    execute format('create policy ow_rbac_read on %I for select using (app_can(%L) or app_can(%L))', t, 'quotations.view', 'enquiries.view');
  end loop;
  -- credit and payments
  foreach t in array array['buyer_credit_snapshots','payment_references']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists ow_read on %I', t);
    execute format('drop policy if exists ow_rbac_read on %I', t);
    execute format('create policy ow_rbac_read on %I for select using (app_can(%L))', t, 'credit.view');
  end loop;
  -- audit and integration logs
  foreach t in array array['audit_logs']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists ow_read on %I', t);
    execute format('drop policy if exists ow_rbac_read on %I', t);
    execute format('create policy ow_rbac_read on %I for select using (app_can(%L))', t, 'audit.view');
  end loop;
  foreach t in array array['integration_events','sync_runs']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists ow_read on %I', t);
    execute format('drop policy if exists ow_rbac_read on %I', t);
    execute format('create policy ow_rbac_read on %I for select using (app_can(%L))', t, 'integrations.view');
  end loop;
end $$;

alter table escalations enable row level security;
drop policy if exists ow_read on escalations;
drop policy if exists ow_rbac_read on escalations;
create policy ow_rbac_read on escalations for select using (app_can('escalations.view_all') or (app_can('escalations.view') and to_department = any(user_departments())));

alter table escalation_messages enable row level security;
drop policy if exists ow_read on escalation_messages;
drop policy if exists ow_rbac_read on escalation_messages;
create policy ow_rbac_read on escalation_messages for select using (exists (select 1 from escalations e where e.id = escalation_id));

alter table department_notifications enable row level security;
drop policy if exists ow_read on department_notifications;
drop policy if exists ow_rbac_read on department_notifications;
create policy ow_rbac_read on department_notifications for select using (app_can('integrations.view') or app_can('escalations.view_all') or department_code = any(user_departments()));

-- Read model for the session: the signed-in user's effective permissions
create or replace view v_my_permissions with (security_invoker = on) as
select distinct rp.permission_code
  from user_roles ur join role_permissions rp on rp.role_code = ur.role_code join profiles p on p.id = ur.user_id and p.is_active
 where ur.user_id = app_user_id();
do $$ begin if exists (select 1 from pg_roles where rolname = 'ow_app') then execute 'grant select on v_my_permissions to ow_app'; end if; end $$;

-- Data freshness per source module, readable by everyone (no message payloads)
create or replace view v_source_freshness with (security_invoker = on) as
select code, name, last_sync_at, last_status from integration_sources;
do $$ begin if exists (select 1 from pg_roles where rolname = 'ow_app') then execute 'grant select on v_source_freshness to ow_app'; end if; end $$;

select set_config('app.seeding', 'off', false);
