-- ORDERWISE 0005 — server-side business logic (PL/pgSQL)
-- Every RPC takes one jsonb argument `p` and returns jsonb, so the same call works through
-- supabase.rpc(name, { p }) and through the embedded PGlite adapter.

---------------------------------------------------------------------------
-- Session / security helpers
---------------------------------------------------------------------------
create or replace function app_user_id() returns uuid
language plpgsql stable as $$
declare v text; u uuid;
begin
  v := nullif(current_setting('app.user_id', true), '');
  if v is not null then return v::uuid; end if;
  if to_regprocedure('auth.uid()') is not null then
    execute 'select auth.uid()' into u;
    return u;
  end if;
  return null;
end $$;

create or replace function app_user_name() returns text
language sql stable as $$ select full_name from profiles where id = app_user_id() $$;

create or replace function app_has_role(r text) returns boolean
language sql stable as $$
  select exists (select 1 from user_roles where user_id = app_user_id() and role_code = r)
$$;

create or replace function app_role_rank() returns int
language sql stable as $$
  select coalesce(max(case role_code when 'head_of_sales' then 3 when 'sales_manager' then 2 when 'merchandiser' then 1 else 0 end), 0)
  from user_roles where user_id = app_user_id()
$$;

create or replace function role_rank(r text) returns int
language sql immutable as $$
  select case r when 'head_of_sales' then 3 when 'sales_manager' then 2 when 'merchandiser' then 1 else 99 end
$$;

-- Writers = merchandiser, sales_manager, head_of_sales (admin only for reference data & integrations).
create or replace function require_writer() returns void
language plpgsql stable as $$
begin
  if app_user_id() is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  -- inbound integration events (e.g. CRM enquiries) may be applied by an admin-triggered sync
  if coalesce(current_setting('app.context', true), '') like 'integration:%' then return; end if;  -- set by ingest_event
  if app_role_rank() < 1 then raise exception 'Your role is read-only for sales transactions' using errcode = '42501'; end if;
end $$;

create or replace function require_role_any(roles text[]) returns void
language plpgsql stable as $$
begin
  if app_user_id() is null then raise exception 'Not signed in' using errcode = '28000'; end if;
  if not exists (select 1 from user_roles where user_id = app_user_id() and role_code = any(roles)) then
    raise exception 'Requires one of roles: %', array_to_string(roles, ', ') using errcode = '42501';
  end if;
end $$;

-- Audit context is a call path within the current transaction, e.g. 'decide_approval > apply_amendment'.
create or replace function set_context(ctx text) returns void
language plpgsql as $$
declare cur text := coalesce(current_setting('app.context', true), '');
begin
  if cur = '' then perform set_config('app.context', ctx, true);
  elsif cur not like '%' || ctx then perform set_config('app.context', cur || ' > ' || ctx, true);
  end if;
end $$;

create or replace function next_doc_no(pfx text) returns text
language plpgsql as $$
declare y int := extract(year from current_date)::int; n int;
begin
  insert into doc_sequences(prefix, year, last_no) values (pfx, y, 1)
  on conflict (prefix, year) do update set last_no = doc_sequences.last_no + 1
  returning last_no into n;
  return pfx || '-' || y || '-' || lpad(n::text, 4, '0');
end $$;

create or replace function usd_rate() returns numeric
language sql stable as $$ select coalesce((select inr_per_unit from fx_rates where currency = 'USD' order by as_of desc limit 1), 88) $$;

---------------------------------------------------------------------------
-- Audit + housekeeping triggers
---------------------------------------------------------------------------
create or replace function trg_audit() returns trigger
language plpgsql as $$
declare oldj jsonb; newj jsonb; changed text[]; uid uuid;
begin
  if current_setting('app.seeding', true) = 'on' then return coalesce(new, old); end if;
  uid := app_user_id();
  if tg_op = 'UPDATE' then
    oldj := to_jsonb(old); newj := to_jsonb(new);
    select array_agg(n.key order by n.key) into changed
      from jsonb_each(newj) n
     where n.value is distinct from oldj -> n.key and n.key <> 'updated_at';
    if changed is null then return new; end if;
  elsif tg_op = 'INSERT' then
    newj := to_jsonb(new);
  else
    oldj := to_jsonb(old);
  end if;
  insert into audit_logs(table_name, row_id, action, changed_fields, old_data, new_data, actor_id, actor_name, context)
  values (tg_table_name, coalesce(newj ->> 'id', oldj ->> 'id'), lower(tg_op), changed, oldj, newj, uid,
          (select full_name from profiles where id = uid), nullif(current_setting('app.context', true), ''));
  return coalesce(new, old);
end $$;

create or replace function trg_touch() returns trigger
language plpgsql as $$ begin new.updated_at := now(); return new; end $$;

do $$
declare t text;
begin
  foreach t in array array['buyers','buyer_contacts','buyer_preferences','styles','enquiries','enquiry_colours','enquiry_size_ratios',
    'costing_sheets','quotations','negotiation_events','sales_orders','sales_order_variants','order_specs','order_documents',
    'order_amendments','approvals','feasibility_assessments','allocation_runs','order_allocations','order_milestones','risks',
    'risk_mitigations','escalations','escalation_messages','factories','factory_capabilities','approval_rules']
  loop
    execute format('create trigger %I after insert or update or delete on %I for each row execute function trg_audit()', 'audit_' || t, t);
  end loop;
  foreach t in array array['buyers','enquiries','quotations','sales_orders','order_milestones']
  loop
    execute format('create trigger %I before update on %I for each row execute function trg_touch()', 'touch_' || t, t);
  end loop;
end $$;

---------------------------------------------------------------------------
-- Order totals
---------------------------------------------------------------------------
create or replace function recalc_order(oid uuid) returns void
language plpgsql as $$
declare fx numeric := usd_rate();
begin
  update sales_orders so set
    total_qty = coalesce(t.qty, 0),
    total_value_usd = coalesce(t.val, 0),
    est_cost_usd = coalesce(t.cost, 0),
    est_margin_pct = case when coalesce(t.val, 0) > 0 then round(((t.val - t.cost) / t.val * 100)::numeric, 2) end
  from (
    select sum(v.quantity) qty,
           sum(v.quantity * v.unit_price_usd) val,
           sum(v.quantity * coalesce(s.cost_per_pc_inr, 0) / fx) cost
      from sales_order_variants v
      left join order_specs s on s.sales_order_id = v.sales_order_id and s.style_id = v.style_id
     where v.sales_order_id = oid
  ) t
  where so.id = oid;
end $$;

create or replace function trg_variant_recalc() returns trigger
language plpgsql as $$
begin
  if current_setting('app.seeding', true) = 'on' then return null; end if;
  perform recalc_order(coalesce(new.sales_order_id, old.sales_order_id));
  return null;
end $$;
create trigger variants_recalc after insert or update or delete on sales_order_variants for each row execute function trg_variant_recalc();
create trigger specs_recalc after insert or update or delete on order_specs for each row execute function trg_variant_recalc();

create or replace function order_snapshot(oid uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'order_no', so.order_no, 'version', so.version, 'status', so.status,
    'ex_factory_date', so.ex_factory_date, 'delivery_date', so.delivery_date,
    'total_qty', so.total_qty, 'total_value_usd', so.total_value_usd, 'est_margin_pct', so.est_margin_pct,
    'variants', coalesce((select jsonb_agg(jsonb_build_object('style_id', v.style_id, 'colour_id', v.colour_id, 'size_code', v.size_code,
                 'quantity', v.quantity, 'unit_price_usd', v.unit_price_usd) order by v.style_id, v.colour_id, v.size_code)
               from sales_order_variants v where v.sales_order_id = so.id), '[]'::jsonb),
    'specs', coalesce((select jsonb_agg(to_jsonb(s) - 'id' - 'sales_order_id') from order_specs s where s.sales_order_id = so.id), '[]'::jsonb))
  from sales_orders so where so.id = oid
$$;

---------------------------------------------------------------------------
-- Credit exposure (Finance snapshot + open order book)
---------------------------------------------------------------------------
create or replace function credit_exposure(bid uuid, extra_usd numeric default 0, exclude_order uuid default null) returns jsonb
language sql stable as $$
  with snap as (
    select * from buyer_credit_snapshots where buyer_id = bid order by as_of desc limit 1
  ), open_orders as (
    select coalesce(sum(total_value_usd), 0) v from sales_orders
     where buyer_id = bid and status in ('pending_approval','confirmed','in_production','on_hold')
       and (exclude_order is null or id <> exclude_order)
  )
  select jsonb_build_object(
    'credit_limit_usd', coalesce((select credit_limit_usd from snap), b.credit_limit_usd),
    'outstanding_usd', coalesce((select outstanding_usd from snap), 0),
    'overdue_usd', coalesce((select overdue_usd from snap), 0),
    'avg_days_to_pay', (select avg_days_to_pay from snap),
    'credit_status', coalesce((select credit_status from snap), 'ok'),
    'open_orders_usd', (select v from open_orders),
    'new_order_usd', extra_usd,
    'exposure_usd', coalesce((select outstanding_usd from snap), 0) + (select v from open_orders) + extra_usd,
    'headroom_usd', coalesce((select credit_limit_usd from snap), b.credit_limit_usd)
                    - (coalesce((select outstanding_usd from snap), 0) + (select v from open_orders) + extra_usd),
    'as_of', (select as_of from snap))
  from buyers b where b.id = bid
$$;

---------------------------------------------------------------------------
-- Approvals
---------------------------------------------------------------------------
create or replace function add_approval(etype text, eid uuid, rule text, summary text) returns uuid
language plpgsql as $$
declare aid uuid;
begin
  insert into approvals(entity_type, entity_id, rule_code, required_role, summary, requested_by)
  select etype, eid, r.code, r.required_role, summary, app_user_id() from approval_rules r where r.code = rule and r.is_active
  returning id into aid;
  return aid;
end $$;

create or replace function pending_approvals(etype text, eid uuid) returns int
language sql stable as $$ select count(*)::int from approvals where entity_type = etype and entity_id = eid and status = 'pending' $$;

create or replace function eval_quotation_approvals(qid uuid) returns text
language plpgsql as $$
declare q quotations; low numeric; crit numeric;
begin
  select * into q from quotations where id = qid;
  select threshold into low from approval_rules where code = 'Q_MARGIN_LOW' and is_active;
  select threshold into crit from approval_rules where code = 'Q_MARGIN_CRIT' and is_active;
  if crit is not null and q.margin_pct < crit then
    perform add_approval('quotation', qid, 'Q_MARGIN_CRIT', format('%s rev %s: margin %s%% is below critical floor %s%%', q.quote_no, q.revision_no, q.margin_pct, crit));
  elsif low is not null and q.margin_pct < low then
    perform add_approval('quotation', qid, 'Q_MARGIN_LOW', format('%s rev %s: margin %s%% is below floor %s%%', q.quote_no, q.revision_no, q.margin_pct, low));
  end if;
  if pending_approvals('quotation', qid) > 0 then
    update quotations set status = 'pending_approval' where id = qid;
    return 'pending_approval';
  end if;
  update quotations set status = 'approved' where id = qid;
  return 'approved';
end $$;

create or replace function eval_order_approvals(oid uuid) returns text
language plpgsql as $$
declare so sales_orders; hv numeric; ce jsonb;
begin
  perform recalc_order(oid);
  select * into so from sales_orders where id = oid;
  perform add_approval('sales_order', oid, 'SO_ACCEPT',
    format('%s: accept order %s pcs, USD %s (margin %s%%)', so.order_no, so.total_qty, to_char(so.total_value_usd, 'FM999,999,990.00'), coalesce(so.est_margin_pct::text, 'n/a')));
  select threshold into hv from approval_rules where code = 'SO_HIGH_VALUE' and is_active;
  if hv is not null and so.total_value_usd > hv then
    perform add_approval('sales_order', oid, 'SO_HIGH_VALUE', format('%s: order value USD %s exceeds USD %s', so.order_no, to_char(so.total_value_usd, 'FM999,999,990'), to_char(hv, 'FM999,999,990')));
  end if;
  ce := credit_exposure(so.buyer_id, 0, null);
  if (ce ->> 'headroom_usd')::numeric < 0 or ce ->> 'credit_status' = 'hold' then
    perform add_approval('sales_order', oid, 'SO_CREDIT', format('%s: buyer exposure USD %s vs limit USD %s (status %s)', so.order_no,
      to_char((ce ->> 'exposure_usd')::numeric, 'FM999,999,990'), to_char((ce ->> 'credit_limit_usd')::numeric, 'FM999,999,990'), ce ->> 'credit_status'));
  end if;
  update sales_orders set status = 'pending_approval' where id = oid;
  return 'pending_approval';
end $$;

create or replace function decide_approval(p jsonb) returns jsonb
language plpgsql as $$
declare a approvals; dec text := p ->> 'decision'; result jsonb := '{}'::jsonb; remaining int;
begin
  perform require_writer();
  perform set_context('decide_approval');
  select * into a from approvals where id = (p ->> 'approval_id')::uuid for update;
  if a.id is null then raise exception 'Approval not found'; end if;
  if a.status <> 'pending' then raise exception 'Approval already %', a.status; end if;
  if dec not in ('approved','rejected') then raise exception 'Decision must be approved or rejected'; end if;
  if app_role_rank() < role_rank(a.required_role) then
    raise exception 'Requires % (or higher) to decide this approval', a.required_role using errcode = '42501';
  end if;
  if a.requested_by = app_user_id() then raise exception 'You cannot approve your own request'; end if;
  if dec = 'rejected' and coalesce(trim(p ->> 'comment'), '') = '' then raise exception 'A comment is required when rejecting'; end if;

  update approvals set status = dec, decided_by = app_user_id(), decided_at = now(), comment = coalesce(p ->> 'comment', '') where id = a.id;
  remaining := pending_approvals(a.entity_type, a.entity_id);

  if a.entity_type = 'quotation' then
    if dec = 'rejected' then
      update approvals set status = 'withdrawn' where entity_type = 'quotation' and entity_id = a.entity_id and status = 'pending';
      update quotations set status = 'draft' where id = a.entity_id;
    elsif remaining = 0 then
      update quotations set status = 'approved' where id = a.entity_id;
    end if;
  elsif a.entity_type = 'sales_order' then
    if dec = 'rejected' then
      update approvals set status = 'withdrawn' where entity_type = 'sales_order' and entity_id = a.entity_id and status = 'pending';
      update sales_orders set status = 'draft' where id = a.entity_id;
    elsif remaining = 0 then
      update sales_orders set status = 'confirmed' where id = a.entity_id;
      perform plan_milestones(a.entity_id, false);
      update order_milestones set actual_date = current_date, status = 'done', progress_pct = 100, source = 'manual'
       where sales_order_id = a.entity_id and milestone_code = 'order_confirmation' and actual_date is null;
      perform emit_outbound('PPC', 'order.confirmed', 'sales_order', a.entity_id, jsonb_build_object('order', order_snapshot(a.entity_id)));
    end if;
  elsif a.entity_type = 'amendment' then
    if dec = 'rejected' then
      update order_amendments set status = 'rejected', decided_by = app_user_id(), decided_at = now() where id = a.entity_id;
    elsif remaining = 0 then
      result := apply_amendment(a.entity_id);
    end if;
  elsif a.entity_type = 'allocation' then
    if dec = 'rejected' then
      update order_allocations set status = 'rejected' where allocation_run_id = a.entity_id and status = 'pending_approval';
    elsif remaining = 0 then
      perform confirm_allocation_run(a.entity_id);
    end if;
  end if;
  return jsonb_build_object('approval_id', a.id, 'decision', dec, 'entity_type', a.entity_type, 'entity_id', a.entity_id, 'remaining', remaining) || result;
end $$;

---------------------------------------------------------------------------
-- Integration: outbound events & notifications
---------------------------------------------------------------------------
create or replace function emit_outbound(dept text, etype text, entity text, eid uuid, payload jsonb) returns uuid
language plpgsql as $$
declare evid uuid; ref text;
begin
  ref := 'OW-' || upper(replace(etype, '.', '-')) || '-' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS');
  insert into integration_events(source_code, direction, event_type, entity_type, entity_ref, source_reference, payload, occurred_at, sync_status, processed_at, is_simulated)
  values (dept, 'outbound', etype, entity, eid::text, ref, payload, now(), 'sent', now(),
          coalesce((select is_simulated from integration_sources where code = dept), true))
  returning id into evid;
  return evid;
end $$;

---------------------------------------------------------------------------
-- Buyers
---------------------------------------------------------------------------
create or replace function upsert_buyer(p jsonb) returns jsonb
language plpgsql as $$
declare bid uuid := nullif(p ->> 'id', '')::uuid; c jsonb;
begin
  perform require_writer();
  perform set_context('upsert_buyer');
  if coalesce(trim(p ->> 'name'), '') = '' then raise exception 'Buyer name is required'; end if;
  if coalesce((p ->> 'credit_limit_usd')::numeric, 0) < 0 then raise exception 'Credit limit cannot be negative'; end if;
  if bid is null then
    insert into buyers(code, name, country, market, segment, payment_term_code, credit_limit_usd, late_penalty_pct_per_week, account_manager_id, status, customer_since, notes, is_sample_data)
    values (upper(p ->> 'code'), p ->> 'name', p ->> 'country', p ->> 'market', coalesce(p ->> 'segment', 'Mid-market'), p ->> 'payment_term_code',
            coalesce((p ->> 'credit_limit_usd')::numeric, 0), coalesce((p ->> 'late_penalty_pct_per_week')::numeric, 0),
            nullif(p ->> 'account_manager_id', '')::uuid, coalesce(p ->> 'status', 'active'), coalesce((p ->> 'customer_since')::date, current_date),
            coalesce(p ->> 'notes', ''), false)
    returning id into bid;
  else
    update buyers set name = p ->> 'name', country = p ->> 'country', market = p ->> 'market', segment = coalesce(p ->> 'segment', segment),
      payment_term_code = p ->> 'payment_term_code', credit_limit_usd = coalesce((p ->> 'credit_limit_usd')::numeric, credit_limit_usd),
      late_penalty_pct_per_week = coalesce((p ->> 'late_penalty_pct_per_week')::numeric, late_penalty_pct_per_week),
      account_manager_id = nullif(p ->> 'account_manager_id', '')::uuid, status = coalesce(p ->> 'status', status), notes = coalesce(p ->> 'notes', notes)
    where id = bid;
  end if;
  if p ? 'contacts' then
    delete from buyer_contacts where buyer_id = bid;
    for c in select * from jsonb_array_elements(p -> 'contacts') loop
      insert into buyer_contacts(buyer_id, name, role, email, phone, is_primary)
      values (bid, c ->> 'name', coalesce(c ->> 'role', ''), c ->> 'email', c ->> 'phone', coalesce((c ->> 'is_primary')::boolean, false));
    end loop;
  end if;
  if p ? 'preferences' then
    delete from buyer_preferences where buyer_id = bid;
    for c in select * from jsonb_array_elements(p -> 'preferences') loop
      insert into buyer_preferences(buyer_id, pref_type, detail) values (bid, c ->> 'pref_type', c ->> 'detail');
    end loop;
  end if;
  return jsonb_build_object('id', bid);
end $$;

---------------------------------------------------------------------------
-- Enquiries
---------------------------------------------------------------------------
create or replace function validate_ratios(arr jsonb, label text) returns void
language plpgsql as $$
declare s numeric;
begin
  if arr is null or jsonb_array_length(arr) = 0 then raise exception '% ratio is required', label; end if;
  select sum((e ->> 'ratio_pct')::numeric) into s from jsonb_array_elements(arr) e;
  if abs(s - 100) > 0.01 then raise exception '% ratio must total 100%% (currently %)', label, s; end if;
end $$;

create or replace function save_enquiry(p jsonb) returns jsonb
language plpgsql as $$
declare eid uuid := nullif(p ->> 'id', '')::uuid; e jsonb; no text; st text;
begin
  perform require_writer();
  perform set_context('save_enquiry');
  perform validate_ratios(p -> 'colours', 'Colour');
  perform validate_ratios(p -> 'sizes', 'Size');
  if coalesce((p ->> 'quantity')::int, 0) <= 0 then raise exception 'Quantity must be greater than zero'; end if;
  if (p ->> 'required_delivery')::date < current_date then raise exception 'Required delivery date is in the past'; end if;
  if eid is null then
    no := next_doc_no('ENQ');
    insert into enquiries(enquiry_no, buyer_id, style_id, style_name, category_code, quantity, target_price_usd, required_delivery,
                          destination_port, incoterm, gsm, fabric_desc, source, crm_ref, owner_id, notes)
    values (no, (p ->> 'buyer_id')::uuid, nullif(p ->> 'style_id', '')::uuid, p ->> 'style_name', p ->> 'category_code', (p ->> 'quantity')::int,
            nullif(p ->> 'target_price_usd', '')::numeric, (p ->> 'required_delivery')::date, coalesce(p ->> 'destination_port', ''),
            coalesce(p ->> 'incoterm', 'FOB'), nullif(p ->> 'gsm', '')::int, coalesce(p ->> 'fabric_desc', ''),
            coalesce(p ->> 'source', 'manual'), p ->> 'crm_ref', app_user_id(), coalesce(p ->> 'notes', ''))
    returning id into eid;
  else
    select status into st from enquiries where id = eid;
    if st in ('won','lost','dropped') then raise exception 'Enquiry is % and can no longer be edited', st; end if;
    update enquiries set buyer_id = (p ->> 'buyer_id')::uuid, style_id = nullif(p ->> 'style_id', '')::uuid, style_name = p ->> 'style_name',
      category_code = p ->> 'category_code', quantity = (p ->> 'quantity')::int, target_price_usd = nullif(p ->> 'target_price_usd', '')::numeric,
      required_delivery = (p ->> 'required_delivery')::date, destination_port = coalesce(p ->> 'destination_port', ''),
      incoterm = coalesce(p ->> 'incoterm', 'FOB'), gsm = nullif(p ->> 'gsm', '')::int, fabric_desc = coalesce(p ->> 'fabric_desc', ''),
      notes = coalesce(p ->> 'notes', '')
    where id = eid;
    delete from enquiry_colours where enquiry_id = eid;
    delete from enquiry_size_ratios where enquiry_id = eid;
  end if;
  for e in select * from jsonb_array_elements(p -> 'colours') loop
    insert into enquiry_colours(enquiry_id, colour_id, ratio_pct) values (eid, (e ->> 'colour_id')::uuid, (e ->> 'ratio_pct')::numeric);
  end loop;
  for e in select * from jsonb_array_elements(p -> 'sizes') loop
    insert into enquiry_size_ratios(enquiry_id, size_code, ratio_pct) values (eid, e ->> 'size_code', (e ->> 'ratio_pct')::numeric);
  end loop;
  return jsonb_build_object('id', eid, 'enquiry_no', (select enquiry_no from enquiries where id = eid));
end $$;

create or replace function set_enquiry_status(p jsonb) returns jsonb
language plpgsql as $$
declare st text := p ->> 'status';
begin
  perform require_writer();
  perform set_context('set_enquiry_status');
  if st not in ('lost','dropped','new') then raise exception 'Only lost, dropped or reopen (new) can be set manually'; end if;
  update enquiries set status = st, notes = case when coalesce(p ->> 'note', '') <> '' then trim(notes || E'\n' || (p ->> 'note')) else notes end
   where id = (p ->> 'id')::uuid;
  return jsonb_build_object('id', p ->> 'id', 'status', st);
end $$;

---------------------------------------------------------------------------
-- Costing & quotations
---------------------------------------------------------------------------
create or replace function save_costing_sheet(p jsonb) returns jsonb
language plpgsql as $$
declare
  eid uuid := (p ->> 'enquiry_id')::uuid; v int; cid uuid; c jsonb; i int := 0;
  direct numeric; total numeric; fx numeric := (p ->> 'fx_rate')::numeric;
  m numeric := coalesce((p ->> 'target_margin_pct')::numeric, 15); cm numeric := coalesce((p ->> 'commission_pct')::numeric, 0);
begin
  perform require_writer();
  perform set_context('save_costing_sheet');
  if jsonb_array_length(coalesce(p -> 'components', '[]')) = 0 then raise exception 'Costing needs at least one component'; end if;
  if m + cm >= 100 then raise exception 'Margin + commission must be below 100%%'; end if;
  select coalesce(max(version), 0) + 1 into v from costing_sheets where enquiry_id = eid;
  insert into costing_sheets(enquiry_id, version, category_code, quantity, sam, efficiency, cost_per_minute_inr, fx_rate, overhead_pct,
                             finance_pct, commission_pct, target_margin_pct, notes, created_by)
  values (eid, v, p ->> 'category_code', (p ->> 'quantity')::int, (p ->> 'sam')::numeric, (p ->> 'efficiency')::numeric,
          (p ->> 'cost_per_minute_inr')::numeric, fx, coalesce((p ->> 'overhead_pct')::numeric, 0), coalesce((p ->> 'finance_pct')::numeric, 0),
          cm, m, coalesce(p ->> 'notes', ''), app_user_id())
  returning id into cid;
  for c in select * from jsonb_array_elements(p -> 'components') loop
    i := i + 1;
    insert into costing_components(costing_sheet_id, component_type, description, uom, qty_per_pc, rate_inr, wastage_pct, amount_inr, basis, sort_order)
    values (cid, c ->> 'component_type', c ->> 'description', coalesce(c ->> 'uom', 'pc'), (c ->> 'qty_per_pc')::numeric, (c ->> 'rate_inr')::numeric,
            coalesce((c ->> 'wastage_pct')::numeric, 0),
            round((c ->> 'qty_per_pc')::numeric * (c ->> 'rate_inr')::numeric * (1 + coalesce((c ->> 'wastage_pct')::numeric, 0) / 100), 4),
            coalesce(c ->> 'basis', ''), i);
  end loop;
  -- Same formula as src/domain/costing.ts (server recomputes so totals cannot drift from components)
  select sum(amount_inr) into direct from costing_components where costing_sheet_id = cid;
  select direct * (1 + overhead_pct / 100) * (1 + finance_pct / 100) into total from costing_sheets where id = cid;
  update costing_sheets set direct_cost_inr = round(direct, 2), total_cost_inr = round(total, 2), total_cost_usd = round(total / fx, 4),
         suggested_fob_usd = ceil((total / fx) / (1 - (m + cm) / 100) * 20) / 20
   where id = cid;
  update enquiries set status = 'costing' where id = eid and status = 'new';
  return jsonb_build_object('id', cid, 'version', v, 'total_cost_inr', round(total, 2), 'total_cost_usd', round(total / fx, 4),
                            'suggested_fob_usd', ceil((total / fx) / (1 - (m + cm) / 100) * 20) / 20);
end $$;

create or replace function quote_margin(fob numeric, cost_usd numeric, commission_pct numeric) returns numeric
language sql immutable as $$ select round(((fob - cost_usd - fob * commission_pct / 100) / fob * 100)::numeric, 2) $$;

create or replace function create_quotation(p jsonb) returns jsonb
language plpgsql as $$
declare cs costing_sheets; e enquiries; prev quotations; qid uuid; qno text; rev int := 0; st text; fob numeric := (p ->> 'fob_usd')::numeric;
begin
  perform require_writer();
  perform set_context('create_quotation');
  select * into cs from costing_sheets where id = (p ->> 'costing_sheet_id')::uuid;
  if cs.id is null then raise exception 'Costing sheet not found'; end if;
  if fob is null or fob <= 0 then raise exception 'FOB price must be greater than zero'; end if;
  select * into e from enquiries where id = cs.enquiry_id;
  if e.status in ('won','lost','dropped') then raise exception 'Enquiry is %', e.status; end if;
  if exists (select 1 from quotations where enquiry_id = e.id and status = 'accepted') then raise exception 'A quotation for this enquiry is already accepted'; end if;
  select * into prev from quotations where enquiry_id = e.id and status <> 'superseded' order by revision_no desc limit 1;
  if prev.id is not null then
    qno := prev.quote_no; rev := prev.revision_no + 1;
    update quotations set status = 'superseded' where enquiry_id = e.id and status <> 'superseded';
    update approvals set status = 'withdrawn' where entity_type = 'quotation' and entity_id = prev.id and status = 'pending';
  else
    qno := next_doc_no('QT');
  end if;
  insert into quotations(quote_no, revision_no, parent_quotation_id, enquiry_id, buyer_id, costing_sheet_id, quantity, fob_usd, total_cost_usd,
                         margin_pct, valid_until, notes, created_by)
  values (qno, rev, prev.id, e.id, e.buyer_id, cs.id, coalesce((p ->> 'quantity')::int, cs.quantity), fob, cs.total_cost_usd,
          quote_margin(fob, cs.total_cost_usd, cs.commission_pct), coalesce((p ->> 'valid_until')::date, current_date + 30), coalesce(p ->> 'notes', ''), app_user_id())
  returning id into qid;
  insert into negotiation_events(quotation_id, party, event_type, price_usd, quantity, note, created_by)
  values (qid, 'orderwise', 'offer', fob, coalesce((p ->> 'quantity')::int, cs.quantity), format('Revision %s issued from costing v%s', rev, cs.version), app_user_id());
  st := eval_quotation_approvals(qid);
  update enquiries set status = 'quoted' where id = e.id;
  return jsonb_build_object('id', qid, 'quote_no', qno, 'revision_no', rev, 'status', st,
                            'margin_pct', (select margin_pct from quotations where id = qid));
end $$;

create or replace function set_quotation_status(p jsonb) returns jsonb
language plpgsql as $$
declare q quotations; st text := p ->> 'status';
begin
  perform require_writer();
  perform set_context('set_quotation_status');
  select * into q from quotations where id = (p ->> 'id')::uuid for update;
  if st = 'sent' and q.status <> 'approved' then raise exception 'Only approved quotations can be sent (current: %)', q.status; end if;
  if st = 'accepted' and q.status not in ('sent','approved') then raise exception 'Quotation must be approved/sent before buyer acceptance (current: %)', q.status; end if;
  if st = 'rejected' and q.status not in ('sent','approved') then raise exception 'Only a sent quotation can be rejected by the buyer'; end if;
  if st not in ('sent','accepted','rejected') then raise exception 'Invalid status %', st; end if;
  update quotations set status = st, sent_on = case when st = 'sent' then current_date else sent_on end where id = q.id;
  if st in ('accepted','rejected') then
    insert into negotiation_events(quotation_id, party, event_type, price_usd, quantity, note, created_by)
    values (q.id, 'buyer', st, q.fob_usd, q.quantity, coalesce(p ->> 'note', ''), app_user_id());
  end if;
  return jsonb_build_object('id', q.id, 'status', st);
end $$;

create or replace function add_negotiation_event(p jsonb) returns jsonb
language plpgsql as $$
declare nid uuid;
begin
  perform require_writer();
  perform set_context('add_negotiation_event');
  if (p ->> 'event_type') in ('accepted','rejected') then raise exception 'Use quotation status actions for acceptance/rejection'; end if;
  insert into negotiation_events(quotation_id, event_date, party, event_type, price_usd, quantity, delivery_date, note, created_by)
  values ((p ->> 'quotation_id')::uuid, coalesce((p ->> 'event_date')::date, current_date), p ->> 'party', p ->> 'event_type',
          nullif(p ->> 'price_usd', '')::numeric, nullif(p ->> 'quantity', '')::int, nullif(p ->> 'delivery_date', '')::date, coalesce(p ->> 'note', ''), app_user_id())
  returning id into nid;
  return jsonb_build_object('id', nid);
end $$;

---------------------------------------------------------------------------
-- Milestones
---------------------------------------------------------------------------
create or replace function plan_milestones(oid uuid, replan boolean) returns void
language plpgsql as $$
declare so sales_orders; lead int; maxd int;
begin
  select * into so from sales_orders where id = oid;
  select max(days_before_ex_factory) into maxd from milestone_types;
  lead := so.ex_factory_date - so.order_date;
  insert into order_milestones(sales_order_id, milestone_code, planned_date)
  select oid, mt.code,
         case when mt.code = 'order_confirmation' then least(so.order_date + 3, so.ex_factory_date)
              when lead >= maxd then so.ex_factory_date - mt.days_before_ex_factory
              else so.order_date + round(greatest(lead, 0) * (maxd - mt.days_before_ex_factory)::numeric / maxd)::int end
    from milestone_types mt
  on conflict (sales_order_id, milestone_code) do update
     set planned_date = excluded.planned_date
   where replan and order_milestones.actual_date is null;
end $$;

create or replace function derive_milestone_status(m order_milestones) returns text
language sql stable as $$
  select case
    when m.status = 'cancelled' then 'cancelled'
    when m.actual_date is not null then 'done'
    when coalesce(m.forecast_date, m.planned_date) > m.planned_date then 'delayed'
    when m.planned_date < current_date then 'delayed'
    when m.progress_pct > 0 then 'in_progress'
    else 'pending' end
$$;

create or replace function refresh_milestone_status(oid uuid) returns void
language plpgsql as $$
declare m order_milestones;
begin
  for m in select * from order_milestones where sales_order_id = oid loop
    update order_milestones set status = derive_milestone_status(m) where id = m.id and status is distinct from derive_milestone_status(m);
  end loop;
end $$;

create or replace function update_milestone(p jsonb) returns jsonb
language plpgsql as $$
declare mid uuid := (p ->> 'id')::uuid; oid uuid;
begin
  perform require_writer();
  perform set_context('update_milestone');
  update order_milestones set
    actual_date = case when p ? 'actual_date' then nullif(p ->> 'actual_date', '')::date else actual_date end,
    forecast_date = case when p ? 'forecast_date' then nullif(p ->> 'forecast_date', '')::date else forecast_date end,
    progress_pct = coalesce((p ->> 'progress_pct')::numeric, progress_pct),
    notes = coalesce(p ->> 'notes', notes), source = 'manual'
  where id = mid returning sales_order_id into oid;
  if oid is null then raise exception 'Milestone not found'; end if;
  update order_milestones set progress_pct = 100 where id = mid and actual_date is not null;
  perform refresh_milestone_status(oid);
  return jsonb_build_object('id', mid);
end $$;

---------------------------------------------------------------------------
-- Sales orders
---------------------------------------------------------------------------
create or replace function insert_order_lines(oid uuid, p jsonb) returns void
language plpgsql as $$
declare s jsonb; v jsonb;
begin
  for s in select * from jsonb_array_elements(coalesce(p -> 'specs', '[]')) loop
    if coalesce((s ->> 'cost_per_pc_inr')::numeric, 0) <= 0 then raise exception 'Cost per piece must be positive'; end if;
    if coalesce((s ->> 'sam')::numeric, 0) <= 0 then raise exception 'SAM must be positive'; end if;
    insert into order_specs(sales_order_id, style_id, sam, gsm, fabric_desc, fabric_per_pc, fabric_uom, fabric_rate_inr, trims_cost_inr, wash_print_inr, cm_cost_inr, cost_per_pc_inr, notes)
    values (oid, (s ->> 'style_id')::uuid, (s ->> 'sam')::numeric, nullif(s ->> 'gsm', '')::int, coalesce(s ->> 'fabric_desc', ''),
            (s ->> 'fabric_per_pc')::numeric, s ->> 'fabric_uom', (s ->> 'fabric_rate_inr')::numeric, coalesce((s ->> 'trims_cost_inr')::numeric, 0),
            coalesce((s ->> 'wash_print_inr')::numeric, 0), coalesce((s ->> 'cm_cost_inr')::numeric, 0), (s ->> 'cost_per_pc_inr')::numeric, coalesce(s ->> 'notes', ''))
    on conflict (sales_order_id, style_id) do update set sam = excluded.sam, gsm = excluded.gsm, fabric_desc = excluded.fabric_desc,
      fabric_per_pc = excluded.fabric_per_pc, fabric_uom = excluded.fabric_uom, fabric_rate_inr = excluded.fabric_rate_inr,
      trims_cost_inr = excluded.trims_cost_inr, wash_print_inr = excluded.wash_print_inr, cm_cost_inr = excluded.cm_cost_inr,
      cost_per_pc_inr = excluded.cost_per_pc_inr;
  end loop;
  if p ? 'variants' then
    delete from sales_order_variants where sales_order_id = oid;
    for v in select * from jsonb_array_elements(p -> 'variants') loop
      if (v ->> 'quantity')::int > 0 then
        insert into sales_order_variants(sales_order_id, style_id, colour_id, size_code, quantity, unit_price_usd)
        values (oid, (v ->> 'style_id')::uuid, (v ->> 'colour_id')::uuid, v ->> 'size_code', (v ->> 'quantity')::int, (v ->> 'unit_price_usd')::numeric);
      end if;
    end loop;
  end if;
  if not exists (select 1 from sales_order_variants v where v.sales_order_id = oid) then raise exception 'Order needs at least one colour/size quantity'; end if;
  if exists (select 1 from sales_order_variants v where v.sales_order_id = oid and not exists (select 1 from order_specs s where s.sales_order_id = oid and s.style_id = v.style_id)) then
    raise exception 'Every style in the matrix needs an order specification';
  end if;
  perform recalc_order(oid);
end $$;

create or replace function save_sales_order(p jsonb) returns jsonb
language plpgsql as $$
declare oid uuid := nullif(p ->> 'id', '')::uuid; st text; no text;
begin
  perform require_writer();
  perform set_context('save_sales_order');
  if coalesce(trim(p ->> 'buyer_po_no'), '') = '' then raise exception 'Buyer PO number is required'; end if;
  if (p ->> 'delivery_date')::date < (p ->> 'ex_factory_date')::date then raise exception 'Delivery date cannot be before ex-factory date'; end if;
  if oid is null then
    if (p ->> 'ex_factory_date')::date <= current_date then raise exception 'Ex-factory date must be in the future'; end if;
    if exists (select 1 from sales_orders where buyer_id = (p ->> 'buyer_id')::uuid and buyer_po_no = p ->> 'buyer_po_no') then
      raise exception 'Buyer PO % is already registered for this buyer', p ->> 'buyer_po_no';
    end if;
    no := next_doc_no('SO');
    insert into sales_orders(order_no, buyer_id, quotation_id, enquiry_id, buyer_po_no, buyer_po_date, season, incoterm, destination_port, ship_mode,
                             ex_factory_date, delivery_date, payment_term_code, priority, remarks, created_by)
    values (no, (p ->> 'buyer_id')::uuid, nullif(p ->> 'quotation_id', '')::uuid, nullif(p ->> 'enquiry_id', '')::uuid, p ->> 'buyer_po_no',
            coalesce((p ->> 'buyer_po_date')::date, current_date), coalesce(p ->> 'season', ''), coalesce(p ->> 'incoterm', 'FOB'),
            coalesce(p ->> 'destination_port', ''), coalesce(p ->> 'ship_mode', 'sea'), (p ->> 'ex_factory_date')::date, (p ->> 'delivery_date')::date,
            coalesce(p ->> 'payment_term_code', (select payment_term_code from buyers where id = (p ->> 'buyer_id')::uuid)),
            coalesce(p ->> 'priority', 'normal'), coalesce(p ->> 'remarks', ''), app_user_id())
    returning id into oid;
    insert into order_documents(sales_order_id, doc_type, title, reference, uploaded_by)
    values (oid, 'buyer_po', 'Buyer purchase order', p ->> 'buyer_po_no', app_user_id());
  else
    select status into st from sales_orders where id = oid;
    if st <> 'draft' then raise exception 'Only draft orders can be edited directly — use an amendment (status %)', st; end if;
    update sales_orders set buyer_po_no = p ->> 'buyer_po_no', buyer_po_date = coalesce((p ->> 'buyer_po_date')::date, buyer_po_date),
      season = coalesce(p ->> 'season', season), destination_port = coalesce(p ->> 'destination_port', destination_port),
      ship_mode = coalesce(p ->> 'ship_mode', ship_mode), ex_factory_date = (p ->> 'ex_factory_date')::date, delivery_date = (p ->> 'delivery_date')::date,
      payment_term_code = coalesce(p ->> 'payment_term_code', payment_term_code), priority = coalesce(p ->> 'priority', priority), remarks = coalesce(p ->> 'remarks', remarks)
    where id = oid;
  end if;
  perform insert_order_lines(oid, p);
  return jsonb_build_object('id', oid, 'order_no', (select order_no from sales_orders where id = oid));
end $$;

create or replace function submit_sales_order(p jsonb) returns jsonb
language plpgsql as $$
declare oid uuid := (p ->> 'id')::uuid; st text;
begin
  perform require_writer();
  perform set_context('submit_sales_order');
  select status into st from sales_orders where id = oid for update;
  if st <> 'draft' then raise exception 'Only draft orders can be submitted (status %)', st; end if;
  perform eval_order_approvals(oid);
  perform plan_milestones(oid, true);
  return jsonb_build_object('id', oid, 'status', 'pending_approval');
end $$;

create or replace function convert_quotation_to_order(p jsonb) returns jsonb
language plpgsql as $$
declare q quotations; e enquiries; cs costing_sheets; sid uuid; oid uuid; fab costing_components; trims numeric; wash numeric; cat garment_categories; res jsonb;
begin
  perform require_writer();
  perform set_context('convert_quotation_to_order');
  select * into q from quotations where id = (p ->> 'quotation_id')::uuid;
  if q.status <> 'accepted' then raise exception 'Only a buyer-accepted quotation can be converted (status %)', q.status; end if;
  if exists (select 1 from sales_orders where quotation_id = q.id) then raise exception 'Quotation already converted'; end if;
  select * into e from enquiries where id = q.enquiry_id;
  select * into cs from costing_sheets where id = q.costing_sheet_id;
  select * into cat from garment_categories where code = cs.category_code;
  sid := e.style_id;
  if sid is null then
    insert into styles(code, buyer_id, name, category_code, fabric_desc, gsm, sam)
    values (next_doc_no('ST'), e.buyer_id, e.style_name, e.category_code, e.fabric_desc, e.gsm, cs.sam) returning id into sid;
    update enquiries set style_id = sid where id = e.id;
  end if;
  select * into fab from costing_components where costing_sheet_id = cs.id and component_type = 'fabric' order by sort_order limit 1;
  select coalesce(sum(amount_inr), 0) into trims from costing_components where costing_sheet_id = cs.id and component_type in ('trim','packing');
  select coalesce(sum(amount_inr), 0) into wash from costing_components where costing_sheet_id = cs.id and component_type in ('wash_print','testing');

  res := save_sales_order(jsonb_build_object(
    'buyer_id', e.buyer_id, 'quotation_id', q.id, 'enquiry_id', e.id, 'buyer_po_no', p ->> 'buyer_po_no', 'buyer_po_date', p ->> 'buyer_po_date',
    'season', p ->> 'season', 'incoterm', e.incoterm, 'destination_port', coalesce(p ->> 'destination_port', e.destination_port),
    'ship_mode', coalesce(p ->> 'ship_mode', 'sea'), 'ex_factory_date', p ->> 'ex_factory_date', 'delivery_date', p ->> 'delivery_date',
    'remarks', coalesce(p ->> 'remarks', ''),
    'specs', jsonb_build_array(jsonb_build_object('style_id', sid, 'sam', cs.sam, 'gsm', e.gsm, 'fabric_desc', e.fabric_desc,
       'fabric_per_pc', round(coalesce(fab.qty_per_pc, 0.2) * (1 + coalesce(fab.wastage_pct, 0) / 100), 5), 'fabric_uom', cat.fabric_uom,
       'fabric_rate_inr', coalesce(fab.rate_inr, cat.fabric_rate_inr), 'trims_cost_inr', trims, 'wash_print_inr', wash,
       'cm_cost_inr', (select coalesce(sum(amount_inr), 0) from costing_components where costing_sheet_id = cs.id and component_type = 'labour'),
       'cost_per_pc_inr', cs.total_cost_inr + round(q.fob_usd * cs.commission_pct / 100 * cs.fx_rate, 2))),
    'variants', (
      with cells as (
        select c.colour_id, s.size_code, q.quantity * c.ratio_pct / 100 * s.ratio_pct / 100 as exact
          from enquiry_colours c cross join enquiry_size_ratios s where c.enquiry_id = e.id and s.enquiry_id = e.id
      ), fl as (
        select *, floor(exact)::int base, exact - floor(exact) frac from cells
      ), ranked as (
        select *, row_number() over (order by frac desc, colour_id, size_code) rn, q.quantity - sum(base) over () remainder from fl
      )
      select jsonb_agg(jsonb_build_object('style_id', sid, 'colour_id', colour_id, 'size_code', size_code,
                       'quantity', base + case when rn <= remainder then 1 else 0 end, 'unit_price_usd', q.fob_usd))
        from ranked)));
  oid := (res ->> 'id')::uuid;
  update enquiries set status = 'won' where id = e.id;
  perform eval_order_approvals(oid);
  perform plan_milestones(oid, true);
  return res || jsonb_build_object('status', 'pending_approval');
end $$;

create or replace function add_order_document(p jsonb) returns jsonb
language plpgsql as $$
declare did uuid;
begin
  perform require_writer();
  perform set_context('add_order_document');
  if coalesce(trim(p ->> 'title'), '') = '' then raise exception 'Document title is required'; end if;
  insert into order_documents(sales_order_id, doc_type, title, reference, revision, uploaded_by)
  values ((p ->> 'sales_order_id')::uuid, p ->> 'doc_type', p ->> 'title', coalesce(p ->> 'reference', ''), coalesce(p ->> 'revision', 'A'), app_user_id())
  returning id into did;
  return jsonb_build_object('id', did);
end $$;

create or replace function set_order_hold(p jsonb) returns jsonb
language plpgsql as $$
declare st text;
begin
  perform require_role_any(array['sales_manager','head_of_sales']);
  perform set_context('set_order_hold');
  select status into st from sales_orders where id = (p ->> 'id')::uuid;
  if (p ->> 'hold')::boolean then
    if st not in ('confirmed','in_production') then raise exception 'Only confirmed/in-production orders can be put on hold'; end if;
    update sales_orders set status = 'on_hold', remarks = trim(remarks || E'\nHold: ' || coalesce(p ->> 'note', '')) where id = (p ->> 'id')::uuid;
  else
    if st <> 'on_hold' then raise exception 'Order is not on hold'; end if;
    update sales_orders set status = case when exists (select 1 from order_milestones where sales_order_id = (p ->> 'id')::uuid and milestone_code = 'production_start' and actual_date is not null) then 'in_production' else 'confirmed' end
     where id = (p ->> 'id')::uuid;
  end if;
  return jsonb_build_object('id', p ->> 'id');
end $$;

---------------------------------------------------------------------------
-- Amendments
---------------------------------------------------------------------------
create or replace function request_amendment(p jsonb) returns jsonb
language plpgsql as $$
declare so sales_orders; aid uuid; ano text; ch jsonb := coalesce(p -> 'changes', '{}'); after jsonb; v jsonb; atype text := p ->> 'amendment_type';
begin
  perform require_writer();
  perform set_context('request_amendment');
  select * into so from sales_orders where id = (p ->> 'sales_order_id')::uuid for update;
  if so.id is null then raise exception 'Order not found'; end if;
  if so.status not in ('confirmed','in_production','on_hold','pending_approval') then raise exception 'Order in status % cannot be amended', so.status; end if;
  if exists (select 1 from order_amendments where sales_order_id = so.id and status = 'pending_approval') then
    raise exception 'Order already has an amendment awaiting approval';
  end if;
  if coalesce(trim(p ->> 'reason'), '') = '' then raise exception 'Amendment reason is required'; end if;
  if ch ? 'ex_factory_date' and (ch ->> 'ex_factory_date')::date <= current_date then raise exception 'New ex-factory date must be in the future'; end if;
  if ch ? 'variants' and atype <> 'cancellation' then
    if (select coalesce(sum((x ->> 'quantity')::int), 0) from jsonb_array_elements(ch -> 'variants') x) <= 0 then
      raise exception 'Amended quantity must be greater than zero (use a cancellation instead)';
    end if;
  end if;
  after := order_snapshot(so.id) || (ch - 'variants' - 'specs');
  if ch ? 'variants' then after := jsonb_set(after, '{variants}', ch -> 'variants'); end if;
  if ch ? 'specs' then after := jsonb_set(after, '{specs}', ch -> 'specs'); end if;
  ano := next_doc_no('AM');
  insert into order_amendments(amendment_no, sales_order_id, amendment_type, reason, buyer_reference, before_snapshot, after_snapshot, impact, requested_by, from_version)
  values (ano, so.id, atype, p ->> 'reason', coalesce(p ->> 'buyer_reference', ''), order_snapshot(so.id), after, coalesce(p -> 'impact', '{}'), app_user_id(), so.version)
  returning id into aid;
  if ch ? 'variants' then
    for v in select * from jsonb_array_elements(ch -> 'variants') loop
      insert into amendment_variant_changes(amendment_id, style_id, colour_id, size_code, old_qty, new_qty)
      select aid, (v ->> 'style_id')::uuid, (v ->> 'colour_id')::uuid, v ->> 'size_code',
             coalesce((select quantity from sales_order_variants x where x.sales_order_id = so.id and x.style_id = (v ->> 'style_id')::uuid
                        and x.colour_id = (v ->> 'colour_id')::uuid and x.size_code = v ->> 'size_code'), 0),
             (v ->> 'quantity')::int;
    end loop;
  end if;
  perform add_approval('amendment', aid, case when atype = 'cancellation' then 'AM_CANCEL' else 'AM_CHANGE' end,
                       format('%s on %s (%s): %s', ano, so.order_no, replace(atype, '_', ' '), p ->> 'reason'));
  return jsonb_build_object('id', aid, 'amendment_no', ano, 'status', 'pending_approval');
end $$;

create or replace function apply_amendment(aid uuid) returns jsonb
language plpgsql as $$
declare a order_amendments; ch jsonb; oid uuid; newv int; old_price numeric;
begin
  perform set_context('apply_amendment');
  select * into a from order_amendments where id = aid for update;
  oid := a.sales_order_id;
  ch := a.after_snapshot;
  if a.amendment_type = 'cancellation' then
    update sales_orders set status = 'cancelled', cancelled_reason = a.reason, version = version + 1 where id = oid returning version into newv;
    update order_milestones set status = 'cancelled' where sales_order_id = oid and actual_date is null;
    update order_allocations set status = 'superseded' where sales_order_id = oid and status in ('proposed','pending_approval','confirmed','sent_to_ppc');
    update risks set status = 'closed', closed_at = now(), closure_note = 'Order cancelled' where sales_order_id = oid and status <> 'closed';
    delete from factory_commitments where sales_order_id = oid;
    perform emit_outbound('PPC', 'order.cancelled', 'sales_order', oid, jsonb_build_object('order_no', (select order_no from sales_orders where id = oid), 'reason', a.reason));
    insert into department_notifications(department_code, entity_type, entity_id, title, body)
    values ('PPC', 'sales_order', oid, 'Order cancelled: ' || (select order_no from sales_orders where id = oid), a.reason);
  else
    select max(unit_price_usd) into old_price from sales_order_variants where sales_order_id = oid;
    update sales_orders set
      ex_factory_date = coalesce((ch ->> 'ex_factory_date')::date, ex_factory_date),
      delivery_date = greatest(coalesce((ch ->> 'delivery_date')::date, delivery_date), coalesce((ch ->> 'ex_factory_date')::date, ex_factory_date)),
      version = version + 1
    where id = oid returning version into newv;
    if a.before_snapshot -> 'specs' is distinct from ch -> 'specs' then
      perform insert_order_lines(oid, jsonb_build_object('specs', ch -> 'specs'));
    end if;
    if a.before_snapshot -> 'variants' is distinct from ch -> 'variants' then
      perform insert_order_lines(oid, jsonb_build_object('variants', ch -> 'variants'));
    end if;
    if ch ? 'unit_price_usd' then
      update sales_order_variants set unit_price_usd = (ch ->> 'unit_price_usd')::numeric where sales_order_id = oid;
    end if;
    perform recalc_order(oid);
    if (a.before_snapshot ->> 'ex_factory_date') is distinct from (ch ->> 'ex_factory_date') then
      perform plan_milestones(oid, true);
    end if;
    perform refresh_milestone_status(oid);
    perform emit_outbound('PPC', 'order.amended', 'sales_order', oid,
      jsonb_build_object('amendment_no', a.amendment_no, 'type', a.amendment_type, 'order', order_snapshot(oid), 'impact', a.impact));
    insert into department_notifications(department_code, entity_type, entity_id, title, body)
    values ('PPC', 'sales_order', oid, 'Order amended: ' || (select order_no from sales_orders where id = oid) || ' v' || newv, a.reason);
  end if;
  update feasibility_assessments set is_stale = true where sales_order_id = oid and not is_stale;
  update order_amendments set status = 'approved', decided_by = app_user_id(), decided_at = now(), applied_version = newv where id = aid;
  return jsonb_build_object('applied_version', newv);
end $$;

---------------------------------------------------------------------------
-- Feasibility & allocation
---------------------------------------------------------------------------
create or replace function save_feasibility_assessment(p jsonb) returns jsonb
language plpgsql as $$
declare fid uuid; oid uuid := nullif(p ->> 'sales_order_id', '')::uuid;
begin
  perform require_writer();
  perform set_context('save_feasibility_assessment');
  if oid is not null then update feasibility_assessments set is_stale = true where sales_order_id = oid and not is_stale; end if;
  insert into feasibility_assessments(sales_order_id, enquiry_id, order_version, factory_id, assessed_by, inputs, checks, overall_status, recommendation,
                                      recommendation_detail, alternatives, on_time_probability, earliest_feasible_date)
  values (oid, nullif(p ->> 'enquiry_id', '')::uuid, (select version from sales_orders where id = oid), nullif(p ->> 'factory_id', '')::uuid, app_user_id(),
          p -> 'inputs', p -> 'checks', p ->> 'overall_status', p ->> 'recommendation', p -> 'recommendation_detail', coalesce(p -> 'alternatives', '[]'),
          nullif(p ->> 'on_time_probability', '')::numeric, nullif(p ->> 'earliest_feasible_date', '')::date)
  returning id into fid;
  return jsonb_build_object('id', fid);
end $$;

create or replace function record_feasibility_decision(p jsonb) returns jsonb
language plpgsql as $$
begin
  perform require_writer();
  perform set_context('record_feasibility_decision');
  if coalesce(trim(p ->> 'note'), '') = '' then raise exception 'A decision note is required'; end if;
  update feasibility_assessments set decision = p ->> 'decision', decision_note = p ->> 'note', decided_by = app_user_id(), decided_at = now()
   where id = (p ->> 'id')::uuid;
  return jsonb_build_object('id', p ->> 'id', 'decision', p ->> 'decision');
end $$;

create or replace function confirm_allocation_run(rid uuid) returns void
language plpgsql as $$
declare oid uuid; pf uuid;
begin
  select sales_order_id into oid from allocation_runs where id = rid;
  update order_allocations set status = 'sent_to_ppc' where allocation_run_id = rid and status in ('proposed','pending_approval','confirmed');
  select factory_id into pf from order_allocations where allocation_run_id = rid order by quantity desc limit 1;
  update sales_orders set primary_factory_id = pf where id = oid;
  perform emit_outbound('PPC', 'allocation.proposed', 'sales_order', oid, jsonb_build_object(
    'order_no', (select order_no from sales_orders where id = oid),
    'allocations', (select jsonb_agg(jsonb_build_object('factory', f.code, 'quantity', a.quantity, 'sah', a.sah)) from order_allocations a join factories f on f.id = a.factory_id where a.allocation_run_id = rid),
    'note', 'Allocation proposal from Sales. Final production scheduling remains with PPC.'));
  insert into department_notifications(department_code, entity_type, entity_id, title, body)
  values ('PPC', 'sales_order', oid, 'Allocation proposal: ' || (select order_no from sales_orders where id = oid), 'Please schedule per proposal or respond with constraints.');
end $$;

create or replace function save_allocation(p jsonb) returns jsonb
language plpgsql as $$
declare oid uuid := (p ->> 'sales_order_id')::uuid; rid uuid; s jsonb; total int; picked int; is_override boolean; st text;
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
  update order_allocations set status = 'superseded' where sales_order_id = oid and status in ('proposed','pending_approval','confirmed','sent_to_ppc');
  update approvals set status = 'withdrawn' where entity_type = 'allocation' and status = 'pending'
     and entity_id in (select id from allocation_runs where sales_order_id = oid);
  insert into allocation_runs(sales_order_id, weights, result, recommended, created_by)
  values (oid, p -> 'weights', p -> 'result', p -> 'recommended', app_user_id()) returning id into rid;
  st := case when is_override then 'pending_approval' else 'confirmed' end;
  for s in select * from jsonb_array_elements(p -> 'selected') loop
    insert into order_allocations(sales_order_id, allocation_run_id, factory_id, quantity, sah, est_cost_usd, score, score_breakdown, is_recommended, status, override_reason, created_by)
    values (oid, rid, (s ->> 'factory_id')::uuid, (s ->> 'quantity')::int, (s ->> 'sah')::numeric, coalesce((s ->> 'est_cost_usd')::numeric, 0),
            nullif(s ->> 'score', '')::numeric, coalesce(s -> 'score_breakdown', '{}'), not is_override, st, nullif(p ->> 'override_reason', ''), app_user_id());
  end loop;
  if is_override then
    perform add_approval('allocation', rid, 'AL_OVERRIDE', format('%s: allocation override — %s', (select order_no from sales_orders where id = oid), p ->> 'override_reason'));
  else
    perform confirm_allocation_run(rid);
    st := 'sent_to_ppc';
  end if;
  return jsonb_build_object('run_id', rid, 'status', st, 'override', is_override);
end $$;

---------------------------------------------------------------------------
-- Risks & escalations
---------------------------------------------------------------------------
create or replace function raise_risk(p jsonb) returns jsonb
language plpgsql as $$
declare rid uuid; existing uuid;
begin
  perform require_writer();
  perform set_context('raise_risk');
  if coalesce(p ->> 'rule_code', '') <> '' then
    select id into existing from risks where sales_order_id = (p ->> 'sales_order_id')::uuid and rule_code = p ->> 'rule_code' and status <> 'closed';
    if existing is not null then
      update risks set severity = p ->> 'severity', probability = nullif(p ->> 'probability', '')::numeric, impact_days = nullif(p ->> 'impact_days', '')::int,
             impact_value_usd = nullif(p ->> 'impact_value_usd', '')::numeric, description = coalesce(p ->> 'description', description)
       where id = existing;
      return jsonb_build_object('id', existing, 'updated', true);
    end if;
  end if;
  insert into risks(risk_no, sales_order_id, category, title, description, probability, impact_days, impact_value_usd, severity, detected_by, rule_code, raised_by)
  values (next_doc_no('RK'), (p ->> 'sales_order_id')::uuid, p ->> 'category', p ->> 'title', coalesce(p ->> 'description', ''),
          nullif(p ->> 'probability', '')::numeric, nullif(p ->> 'impact_days', '')::int, nullif(p ->> 'impact_value_usd', '')::numeric,
          p ->> 'severity', coalesce(p ->> 'detected_by', 'user'), nullif(p ->> 'rule_code', ''), app_user_id())
  returning id into rid;
  return jsonb_build_object('id', rid, 'updated', false);
end $$;

create or replace function update_risk(p jsonb) returns jsonb
language plpgsql as $$
begin
  perform require_writer();
  perform set_context('update_risk');
  if p ->> 'status' = 'closed' and coalesce(trim(p ->> 'note'), '') = '' then raise exception 'Closure note is required'; end if;
  update risks set status = p ->> 'status', closed_at = case when p ->> 'status' = 'closed' then now() end,
         closure_note = case when p ->> 'status' = 'closed' then p ->> 'note' else closure_note end
   where id = (p ->> 'id')::uuid;
  return jsonb_build_object('id', p ->> 'id');
end $$;

create or replace function add_mitigation(p jsonb) returns jsonb
language plpgsql as $$
declare mid uuid;
begin
  perform require_writer();
  perform set_context('add_mitigation');
  if coalesce(trim(p ->> 'action'), '') = '' then raise exception 'Mitigation action is required'; end if;
  insert into risk_mitigations(risk_id, action, owner_name, due_date, created_by)
  values ((p ->> 'risk_id')::uuid, p ->> 'action', coalesce(p ->> 'owner_name', ''), nullif(p ->> 'due_date', '')::date, app_user_id()) returning id into mid;
  update risks set status = 'mitigating' where id = (p ->> 'risk_id')::uuid and status = 'open';
  return jsonb_build_object('id', mid);
end $$;

create or replace function complete_mitigation(p jsonb) returns jsonb
language plpgsql as $$
begin
  perform require_writer();
  update risk_mitigations set status = 'done' where id = (p ->> 'id')::uuid;
  return jsonb_build_object('id', p ->> 'id');
end $$;

create or replace function send_escalation(p jsonb) returns jsonb
language plpgsql as $$
declare e escalations; evid uuid;
begin
  perform require_writer();
  perform set_context('send_escalation');
  select * into e from escalations where id = (p ->> 'id')::uuid for update;
  if e.status <> 'raised' then raise exception 'Escalation already %', e.status; end if;
  evid := emit_outbound(e.to_department, 'escalation.created', 'escalation', e.id, jsonb_build_object(
    'esc_no', e.esc_no, 'order_no', (select order_no from sales_orders where id = e.sales_order_id), 'severity', e.severity, 'reason', e.reason,
    'requested_action', e.requested_action, 'expected_resolution_date', e.expected_resolution_date, 'owner', e.owner_name));
  update escalations set status = 'sent', sent_at = now(), outbound_event_id = evid where id = e.id;
  insert into department_notifications(department_code, entity_type, entity_id, title, body)
  values (e.to_department, 'escalation', e.id, e.esc_no || ' · ' || e.severity || ' · ' || (select order_no from sales_orders where id = e.sales_order_id), e.reason);
  insert into escalation_messages(escalation_id, direction, author_name, department_code, body, status_change, event_id)
  values (e.id, 'system', 'ORDERWISE', e.to_department, 'Escalation sent to ' || e.to_department || ' via integration layer', 'sent', evid);
  return jsonb_build_object('id', e.id, 'status', 'sent');
end $$;

create or replace function raise_escalation(p jsonb) returns jsonb
language plpgsql as $$
declare eid uuid; eno text;
begin
  perform require_writer();
  perform set_context('raise_escalation');
  if coalesce(trim(p ->> 'reason'), '') = '' then raise exception 'Reason is required'; end if;
  if coalesce(trim(p ->> 'owner_name'), '') = '' then raise exception 'Responsible owner is required'; end if;
  if (p ->> 'expected_resolution_date')::date < current_date then raise exception 'Expected resolution date cannot be in the past'; end if;
  eno := next_doc_no('ESC');
  insert into escalations(esc_no, risk_id, sales_order_id, to_department, owner_name, severity, reason, requested_action, expected_resolution_date, raised_by)
  values (eno, nullif(p ->> 'risk_id', '')::uuid, (p ->> 'sales_order_id')::uuid, p ->> 'to_department', p ->> 'owner_name', p ->> 'severity',
          p ->> 'reason', coalesce(p ->> 'requested_action', ''), (p ->> 'expected_resolution_date')::date, app_user_id())
  returning id into eid;
  insert into escalation_messages(escalation_id, direction, author_name, department_code, body, status_change)
  values (eid, 'sales_to_dept', coalesce(app_user_name(), 'Sales'), p ->> 'to_department',
          trim(p ->> 'reason' || case when coalesce(p ->> 'requested_action', '') <> '' then E'\nRequested action: ' || (p ->> 'requested_action') else '' end), 'raised');
  update risks set status = 'mitigating' where id = nullif(p ->> 'risk_id', '')::uuid and status = 'open';
  if coalesce((p ->> 'send_now')::boolean, true) then perform send_escalation(jsonb_build_object('id', eid)); end if;
  return jsonb_build_object('id', eid, 'esc_no', eno);
end $$;

-- Department side (simulated inbox) or Sales side update with message.
create or replace function escalation_update(p jsonb) returns jsonb
language plpgsql as $$
declare e escalations; st text := nullif(p ->> 'status', ''); as_dept boolean := coalesce((p ->> 'as_department')::boolean, false);
        order_rank int; new_rank int; evid uuid;
begin
  perform require_writer();
  perform set_context(case when as_dept then 'department_response' else 'sales_escalation_update' end);
  select * into e from escalations where id = (p ->> 'id')::uuid for update;
  if e.id is null then raise exception 'Escalation not found'; end if;
  if st is null and coalesce(trim(p ->> 'body'), '') = '' then raise exception 'Message or status change is required'; end if;
  if st is not null then
    order_rank := array_position(array['raised','sent','acknowledged','in_progress','resolved'], e.status);
    new_rank := array_position(array['raised','sent','acknowledged','in_progress','resolved'], st);
    if new_rank is null then raise exception 'Invalid status %', st; end if;
    if e.status = 'raised' then raise exception 'Send the escalation before updating it'; end if;
    if st = 'in_progress' and e.status = 'resolved' and not as_dept then
      null; -- reopen by Sales is allowed
    elsif new_rank <= order_rank then
      raise exception 'Cannot move escalation from % to %', e.status, st;
    end if;
    if st = 'resolved' and coalesce(trim(p ->> 'body'), '') = '' then raise exception 'A resolution note is required'; end if;
  end if;
  if as_dept then
    evid := gen_random_uuid();
    insert into integration_events(id, source_code, direction, event_type, entity_type, entity_ref, source_reference, payload, occurred_at, sync_status, processed_at, is_simulated)
    values (evid, e.to_department, 'inbound', 'escalation.response', 'escalation', e.id::text,
            e.to_department || '-RESP-' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSMS'),
            jsonb_build_object('esc_no', e.esc_no, 'status', st, 'message', p ->> 'body', 'author', p ->> 'author_name'), now(), 'applied', now(),
            coalesce((select is_simulated from integration_sources where code = e.to_department), true));
  end if;
  if st is not null then
    update escalations set status = st,
      acknowledged_at = case when st = 'acknowledged' then now() else acknowledged_at end,
      in_progress_at = case when st = 'in_progress' then coalesce(in_progress_at, now()) else in_progress_at end,
      resolved_at = case when st = 'resolved' then now() when st = 'in_progress' then null else resolved_at end,
      resolution_note = case when st = 'resolved' then p ->> 'body' else resolution_note end
    where id = e.id;
  end if;
  insert into escalation_messages(escalation_id, direction, author_name, department_code, body, status_change, event_id)
  values (e.id, case when as_dept then 'dept_to_sales' else 'sales_to_dept' end,
          coalesce(nullif(p ->> 'author_name', ''), case when as_dept then e.owner_name else coalesce(app_user_name(), 'Sales') end),
          e.to_department, coalesce(nullif(p ->> 'body', ''), 'Status changed to ' || st), st, evid);
  if not as_dept and coalesce(trim(p ->> 'body'), '') <> '' then
    perform emit_outbound(e.to_department, 'escalation.message', 'escalation', e.id, jsonb_build_object('esc_no', e.esc_no, 'message', p ->> 'body', 'status', st));
  end if;
  return jsonb_build_object('id', e.id, 'status', coalesce(st, e.status));
end $$;

---------------------------------------------------------------------------
-- Integration ingestion (inbound events from other ERP modules — simulated in this build)
---------------------------------------------------------------------------
create or replace function start_sync_run(p jsonb) returns jsonb
language plpgsql as $$
declare rid uuid;
begin
  perform require_role_any(array['admin','merchandiser','sales_manager','head_of_sales']);
  insert into sync_runs(source_code, triggered_by) values (p ->> 'source_code', app_user_id()) returning id into rid;
  return jsonb_build_object('id', rid);
end $$;

create or replace function finish_sync_run(p jsonb) returns jsonb
language plpgsql as $$
declare r sync_runs; n int; f int; st text;
begin
  select * into r from sync_runs where id = (p ->> 'id')::uuid;
  select count(*), count(*) filter (where sync_status = 'failed') into n, f from integration_events where sync_run_id = r.id;
  st := case when n > 0 and f = n then 'failed' when f > 0 then 'partial' else 'ok' end;
  update sync_runs set finished_at = now(), events_count = n, failed_count = f, status = st where id = r.id;
  update integration_sources set last_sync_at = now(), last_status = st where code = r.source_code;
  return jsonb_build_object('id', r.id, 'status', st, 'events', n, 'failed', f);
end $$;

create or replace function apply_inbound(ev integration_events) returns void
language plpgsql as $$
declare pl jsonb := ev.payload; oid uuid; mid uuid; bid uuid; fid uuid;
begin
  if pl ? 'order_no' then
    select id into oid from sales_orders where order_no = pl ->> 'order_no';
    if oid is null then raise exception 'Unknown order %', pl ->> 'order_no'; end if;
  end if;
  case ev.event_type
  when 'ppc.capacity_snapshot' then
    select id into fid from factories where code = pl ->> 'factory_code';
    if fid is null then raise exception 'Unknown factory %', pl ->> 'factory_code'; end if;
    insert into factory_capacity_snapshots(factory_id, week_start, available_minutes, committed_minutes, as_of, source_event_id)
    values (fid, (pl ->> 'week_start')::date, (pl ->> 'available_minutes')::numeric, (pl ->> 'committed_minutes')::numeric, ev.occurred_at, ev.id)
    on conflict (factory_id, week_start) do update set available_minutes = excluded.available_minutes, committed_minutes = excluded.committed_minutes,
      as_of = excluded.as_of, source_event_id = excluded.source_event_id;
  when 'inventory.stock_level' then
    select id into mid from materials where code = pl ->> 'material_code';
    if mid is null then raise exception 'Unknown material %', pl ->> 'material_code'; end if;
    insert into material_stock_snapshots(material_id, factory_id, on_hand, allocated, as_of, source_event_id)
    values (mid, (select id from factories where code = pl ->> 'factory_code'), (pl ->> 'on_hand')::numeric, coalesce((pl ->> 'allocated')::numeric, 0), ev.occurred_at, ev.id);
  when 'procurement.po_status' then
    select id into mid from materials where code = pl ->> 'material_code';
    if mid is null then raise exception 'Unknown material %', pl ->> 'material_code'; end if;
    update procurement_status set eta = (pl ->> 'eta')::date, status = pl ->> 'status', quantity = coalesce((pl ->> 'quantity')::numeric, quantity),
           updated_at = ev.occurred_at, source_event_id = ev.id
     where po_ref = pl ->> 'po_ref';
    if not found then
      insert into procurement_status(material_id, sales_order_id, po_ref, quantity, eta, status, updated_at, source_event_id)
      values (mid, oid, pl ->> 'po_ref', (pl ->> 'quantity')::numeric, (pl ->> 'eta')::date, pl ->> 'status', ev.occurred_at, ev.id);
    end if;
    if pl ->> 'status' = 'received' and oid is not null then
      update order_milestones set actual_date = ev.occurred_at::date, progress_pct = 100, source = 'integration', source_event_id = ev.id
       where sales_order_id = oid and milestone_code = 'material_ready' and actual_date is null;
    elsif pl ->> 'status' = 'delayed' and oid is not null then
      update order_milestones set forecast_date = (pl ->> 'eta')::date, source = 'integration', source_event_id = ev.id, notes = coalesce(pl ->> 'reason', notes)
       where sales_order_id = oid and milestone_code = 'material_ready' and actual_date is null;
    end if;
  when 'production.output' then
    update order_milestones set progress_pct = least(100, (pl ->> 'progress_pct')::numeric), source = 'integration', source_event_id = ev.id,
           actual_date = case when (pl ->> 'progress_pct')::numeric >= 100 then ev.occurred_at::date else actual_date end,
           forecast_date = coalesce(nullif(pl ->> 'forecast_completion', '')::date, forecast_date)
     where sales_order_id = oid and milestone_code = 'production';
    update order_milestones set actual_date = coalesce(actual_date, ev.occurred_at::date), progress_pct = 100, source = 'integration', source_event_id = ev.id
     where sales_order_id = oid and milestone_code = 'production_start' and actual_date is null and (pl ->> 'progress_pct')::numeric > 0;
    update sales_orders set status = 'in_production' where id = oid and status = 'confirmed' and (pl ->> 'progress_pct')::numeric > 0;
  when 'quality.inspection' then
    if pl ->> 'result' = 'pass' then
      update order_milestones set actual_date = ev.occurred_at::date, progress_pct = 100, source = 'integration', source_event_id = ev.id, notes = 'Inspection passed'
       where sales_order_id = oid and milestone_code = 'quality_clearance';
    else
      update order_milestones set forecast_date = ev.occurred_at::date + coalesce((pl ->> 'reinspection_days')::int, 3), source = 'integration', source_event_id = ev.id,
             notes = 'Inspection failed: ' || coalesce(pl ->> 'defects', '')
       where sales_order_id = oid and milestone_code = 'quality_clearance' and actual_date is null;
    end if;
  when 'warehouse.packing' then
    update order_milestones set progress_pct = least(100, (pl ->> 'packed_pct')::numeric), source = 'integration', source_event_id = ev.id,
           actual_date = case when (pl ->> 'packed_pct')::numeric >= 100 then ev.occurred_at::date else actual_date end
     where sales_order_id = oid and milestone_code = 'packing';
  when 'logistics.dispatch' then
    if pl ->> 'status' in ('ready','shipped') then
      update order_milestones set actual_date = coalesce(actual_date, ev.occurred_at::date), progress_pct = 100, source = 'integration', source_event_id = ev.id
       where sales_order_id = oid and milestone_code = 'dispatch_ready';
    end if;
    if pl ->> 'status' = 'shipped' then
      update order_milestones set actual_date = ev.occurred_at::date, progress_pct = 100, source = 'integration', source_event_id = ev.id,
             notes = coalesce('Vessel ' || (pl ->> 'vessel'), notes)
       where sales_order_id = oid and milestone_code = 'shipment';
      update sales_orders set status = 'shipped' where id = oid and status in ('confirmed','in_production');
    end if;
  when 'milestone.forecast' then
    update order_milestones set forecast_date = (pl ->> 'forecast_date')::date, source = 'integration', source_event_id = ev.id, notes = coalesce(pl ->> 'reason', notes)
     where sales_order_id = oid and milestone_code = pl ->> 'milestone_code' and actual_date is null;
  when 'finance.credit_update' then
    select id into bid from buyers where code = pl ->> 'buyer_code';
    if bid is null then raise exception 'Unknown buyer %', pl ->> 'buyer_code'; end if;
    insert into buyer_credit_snapshots(buyer_id, credit_limit_usd, outstanding_usd, overdue_usd, avg_days_to_pay, credit_status, as_of, source_event_id)
    values (bid, (pl ->> 'credit_limit_usd')::numeric, (pl ->> 'outstanding_usd')::numeric, coalesce((pl ->> 'overdue_usd')::numeric, 0),
            nullif(pl ->> 'avg_days_to_pay', '')::numeric, pl ->> 'credit_status', ev.occurred_at, ev.id);
  when 'finance.payment' then
    select id into bid from buyers where code = pl ->> 'buyer_code';
    if bid is null then raise exception 'Unknown buyer %', pl ->> 'buyer_code'; end if;
    insert into payment_references(buyer_id, sales_order_id, invoice_no, invoice_date, due_date, amount_usd, paid_date, paid_amount_usd, status, source_event_id)
    values (bid, oid, pl ->> 'invoice_no', (pl ->> 'invoice_date')::date, (pl ->> 'due_date')::date, (pl ->> 'amount_usd')::numeric,
            nullif(pl ->> 'paid_date', '')::date, coalesce((pl ->> 'paid_amount_usd')::numeric, 0), pl ->> 'status', ev.id)
    on conflict (invoice_no) do update set paid_date = excluded.paid_date, paid_amount_usd = excluded.paid_amount_usd, status = excluded.status, source_event_id = excluded.source_event_id;
  when 'crm.enquiry' then
    if exists (select 1 from enquiries where crm_ref = pl ->> 'crm_ref') then return; end if;
    select id into bid from buyers where code = pl ->> 'buyer_code';
    if bid is null then raise exception 'Unknown buyer %', pl ->> 'buyer_code'; end if;
    perform save_enquiry(jsonb_build_object('buyer_id', bid, 'style_name', pl ->> 'style_name', 'category_code', pl ->> 'category_code',
      'quantity', pl ->> 'quantity', 'target_price_usd', pl ->> 'target_price_usd', 'required_delivery', pl ->> 'required_delivery',
      'destination_port', pl ->> 'destination_port', 'gsm', pl ->> 'gsm', 'fabric_desc', pl ->> 'fabric_desc', 'source', 'crm', 'crm_ref', pl ->> 'crm_ref',
      'notes', 'Received from CRM (simulated)',
      'colours', (select jsonb_agg(jsonb_build_object('colour_id', c.id, 'ratio_pct', x ->> 'ratio_pct')) from jsonb_array_elements(pl -> 'colours') x join colours c on c.code = x ->> 'code'),
      'sizes', pl -> 'sizes'));
  else
    raise exception 'Unsupported event type %', ev.event_type;
  end case;
  if oid is not null then perform refresh_milestone_status(oid); end if;
end $$;

create or replace function ingest_event(p jsonb) returns jsonb
language plpgsql as $$
declare ev integration_events; err text;
begin
  perform require_role_any(array['admin','merchandiser','sales_manager','head_of_sales']);
  perform set_context('integration:' || (p ->> 'source_code'));
  insert into integration_events(source_code, direction, event_type, entity_type, entity_ref, source_reference, payload, occurred_at, sync_status, is_simulated, sync_run_id)
  values (p ->> 'source_code', 'inbound', p ->> 'event_type', p ->> 'entity_type', p ->> 'entity_ref', p ->> 'source_reference', p -> 'payload',
          coalesce((p ->> 'occurred_at')::timestamptz, now()), 'received',
          coalesce((select is_simulated from integration_sources where code = p ->> 'source_code'), true), nullif(p ->> 'sync_run_id', '')::uuid)
  returning * into ev;
  begin
    perform apply_inbound(ev);
    update integration_events set sync_status = 'applied', processed_at = now() where id = ev.id;
    return jsonb_build_object('id', ev.id, 'sync_status', 'applied');
  exception when others then
    get stacked diagnostics err = message_text;
    update integration_events set sync_status = 'failed', processed_at = now(), error = err where id = ev.id;
    return jsonb_build_object('id', ev.id, 'sync_status', 'failed', 'error', err);
  end;
end $$;

create or replace function mark_notification_read(p jsonb) returns jsonb
language plpgsql as $$
begin
  update department_notifications set status = 'read' where id = (p ->> 'id')::uuid;
  return jsonb_build_object('id', p ->> 'id');
end $$;

create or replace function get_credit_exposure(p jsonb) returns jsonb
language sql stable as $$
  select credit_exposure((p ->> 'buyer_id')::uuid, coalesce((p ->> 'extra_usd')::numeric, 0), nullif(p ->> 'exclude_order_id', '')::uuid)
$$;
