-- ORDERWISE 0006 — read models. All screens read from these views so figures stay consistent.
-- security_invoker makes RLS of the underlying tables apply in Supabase.

create or replace view v_milestones with (security_invoker = on) as
select m.*, mt.name as milestone_name, mt.seq, mt.owner_dept,
       case
         when m.actual_date is not null then m.actual_date - m.planned_date
         else greatest(coalesce(m.forecast_date, m.planned_date) - m.planned_date,
                       case when m.planned_date < current_date then current_date - m.planned_date else 0 end)
       end as slip_days
  from order_milestones m join milestone_types mt on mt.code = m.milestone_code;

create or replace view v_order_slip with (security_invoker = on) as
select so.id as sales_order_id,
       count(m.id) as milestones_total,
       count(m.id) filter (where m.actual_date is not null) as milestones_done,
       (select vm.milestone_name from v_milestones vm where vm.sales_order_id = so.id and vm.actual_date is null and vm.status <> 'cancelled' order by vm.seq limit 1) as next_milestone,
       (select vm.planned_date from v_milestones vm where vm.sales_order_id = so.id and vm.actual_date is null and vm.status <> 'cancelled' order by vm.seq limit 1) as next_milestone_date,
       case
         when bool_or(m.milestone_code = 'shipment' and m.actual_date is not null) then
           max(m.slip_days) filter (where m.milestone_code = 'shipment')
         else greatest(0,
           coalesce((select vm.slip_days from v_milestones vm where vm.sales_order_id = so.id and vm.actual_date is not null order by vm.seq desc limit 1), 0),
           coalesce(max(m.slip_days) filter (where m.actual_date is null and m.status <> 'cancelled'), 0))
       end as projected_slip_days,
       bool_or(m.milestone_code = 'shipment' and m.actual_date is not null) as shipped
  from sales_orders so left join v_milestones m on m.sales_order_id = so.id
 group by so.id;

create or replace view v_order_summary with (security_invoker = on) as
select so.id, so.order_no, so.buyer_id, b.code as buyer_code, b.name as buyer_name, b.market, so.buyer_po_no, so.buyer_po_date, so.season,
       so.status, so.version, so.order_date, so.ex_factory_date, so.delivery_date, so.ship_mode, so.destination_port, so.priority,
       so.total_qty, so.total_value_usd, so.est_cost_usd, so.est_margin_pct, so.quotation_id, so.enquiry_id, so.payment_term_code,
       so.primary_factory_id, f.code as factory_code, f.name as factory_name, so.created_at, so.updated_at, so.is_sample_data,
       (select string_agg(distinct gc.name, ', ') from order_specs os join styles st on st.id = os.style_id join garment_categories gc on gc.code = st.category_code where os.sales_order_id = so.id) as categories,
       (select string_agg(distinct st.code, ', ') from order_specs os join styles st on st.id = os.style_id where os.sales_order_id = so.id) as style_codes,
       so.ex_factory_date - current_date as days_to_ex_factory,
       sl.milestones_done, sl.milestones_total, sl.next_milestone, sl.next_milestone_date,
       case when so.status in ('cancelled','draft') then 0 else coalesce(sl.projected_slip_days, 0) end as projected_slip_days,
       so.ex_factory_date + case when so.status in ('cancelled','draft') then 0 else coalesce(sl.projected_slip_days, 0) end as projected_ex_factory,
       (select count(*) from risks r where r.sales_order_id = so.id and r.status <> 'closed') as open_risks,
       (select max(case r.severity when 'critical' then 4 when 'high' then 3 when 'medium' then 2 else 1 end) from risks r where r.sales_order_id = so.id and r.status <> 'closed') as max_risk_rank,
       (select count(*) from escalations e where e.sales_order_id = so.id and e.status <> 'resolved') as open_escalations,
       (select count(*) from approvals a where a.entity_type = 'sales_order' and a.entity_id = so.id and a.status = 'pending') as pending_approvals,
       (select count(*) from order_amendments a where a.sales_order_id = so.id) as amendments,
       case
         when so.status in ('cancelled','closed','shipped','draft') then 'none'
         when coalesce(sl.projected_slip_days, 0) >= 10 or (select bool_or(r.severity = 'critical') from risks r where r.sales_order_id = so.id and r.status <> 'closed') then 'critical'
         when coalesce(sl.projected_slip_days, 0) >= 5 or (select bool_or(r.severity = 'high') from risks r where r.sales_order_id = so.id and r.status <> 'closed') then 'high'
         when coalesce(sl.projected_slip_days, 0) >= 1 or (select bool_or(r.severity = 'medium') from risks r where r.sales_order_id = so.id and r.status <> 'closed') then 'medium'
         when (select count(*) from risks r where r.sales_order_id = so.id and r.status <> 'closed') > 0 then 'low'
         else 'none'
       end as risk_level,
       case when so.status in ('shipped','closed') then coalesce(sl.projected_slip_days, 0) <= 0 end as shipped_on_time
  from sales_orders so
  join buyers b on b.id = so.buyer_id
  left join factories f on f.id = so.primary_factory_id
  left join v_order_slip sl on sl.sales_order_id = so.id;

create or replace view v_order_variants with (security_invoker = on) as
select v.*, st.code as style_code, st.name as style_name, c.code as colour_code, c.name as colour_name, c.hex as colour_hex, sz.sort_order as size_sort,
       sz.grading_factor, v.quantity * v.unit_price_usd as value_usd
  from sales_order_variants v
  join styles st on st.id = v.style_id
  join colours c on c.id = v.colour_id
  join sizes sz on sz.code = v.size_code;

create or replace view v_buyer_summary with (security_invoker = on) as
select b.*, pt.name as payment_term_name, pt.method as payment_method, pt.credit_days,
       p.full_name as account_manager_name,
       cs.credit_limit_usd as fin_credit_limit_usd, cs.outstanding_usd, cs.overdue_usd, cs.avg_days_to_pay as fin_avg_days_to_pay, cs.credit_status, cs.as_of as credit_as_of,
       (credit_exposure(b.id) ->> 'exposure_usd')::numeric as exposure_usd,
       (credit_exposure(b.id) ->> 'headroom_usd')::numeric as headroom_usd,
       (select count(*) from sales_orders so where so.buyer_id = b.id and so.status not in ('cancelled','draft')) as orders_total,
       (select count(*) from sales_orders so where so.buyer_id = b.id and so.status in ('pending_approval','confirmed','in_production','on_hold')) as orders_active,
       (select count(*) from sales_orders so where so.buyer_id = b.id and so.status in ('shipped','closed')) as orders_completed,
       (select count(*) from sales_orders so where so.buyer_id = b.id and so.status = 'cancelled') as orders_cancelled,
       (select coalesce(sum(so.total_value_usd), 0) from sales_orders so where so.buyer_id = b.id and so.status not in ('cancelled','draft')) as order_value_usd,
       (select coalesce(sum(so.total_value_usd), 0) from sales_orders so where so.buyer_id = b.id and so.status in ('shipped','closed')) as shipped_value_usd,
       (select case when sum(so.total_value_usd) > 0 then round(sum(so.total_value_usd - so.est_cost_usd) / sum(so.total_value_usd) * 100, 2) end
          from sales_orders so where so.buyer_id = b.id and so.status not in ('cancelled','draft')) as weighted_margin_pct,
       (select count(*) from order_amendments a join sales_orders so on so.id = a.sales_order_id where so.buyer_id = b.id and a.amendment_type <> 'cancellation') as amendments,
       (select count(*) from order_amendments a join sales_orders so on so.id = a.sales_order_id where so.buyer_id = b.id and a.amendment_type = 'cancellation' and a.status = 'approved') as cancellations,
       (select round(avg(case when v.shipped_on_time then 100.0 else 0 end), 1) from v_order_summary v where v.buyer_id = b.id and v.shipped_on_time is not null) as otd_pct,
       (select round(avg(pr.paid_date - pr.invoice_date), 1) from payment_references pr where pr.buyer_id = b.id and pr.paid_date is not null) as avg_days_to_pay,
       (select round(avg(greatest(0, pr.paid_date - pr.due_date)), 1) from payment_references pr where pr.buyer_id = b.id and pr.paid_date is not null) as avg_days_late_payment,
       (select count(*) from enquiries e where e.buyer_id = b.id) as enquiries_total,
       (select count(*) from enquiries e where e.buyer_id = b.id and e.status = 'won') as enquiries_won
  from buyers b
  join payment_terms pt on pt.code = b.payment_term_code
  left join profiles p on p.id = b.account_manager_id
  left join lateral (select * from buyer_credit_snapshots c where c.buyer_id = b.id order by c.as_of desc limit 1) cs on true;

create or replace view v_enquiry_summary with (security_invoker = on) as
select e.*, b.name as buyer_name, b.code as buyer_code, gc.name as category_name, p.full_name as owner_name,
       (select count(*) from costing_sheets cs where cs.enquiry_id = e.id) as costing_versions,
       (select q.quote_no || ' r' || q.revision_no from quotations q where q.enquiry_id = e.id and q.status <> 'superseded' order by q.revision_no desc limit 1) as current_quote,
       (select q.status from quotations q where q.enquiry_id = e.id and q.status <> 'superseded' order by q.revision_no desc limit 1) as quote_status,
       (select q.fob_usd from quotations q where q.enquiry_id = e.id and q.status <> 'superseded' order by q.revision_no desc limit 1) as quoted_fob_usd,
       (select so.order_no from sales_orders so where so.enquiry_id = e.id limit 1) as order_no,
       e.required_delivery - current_date as days_to_delivery,
       current_date - e.received_on as age_days
  from enquiries e
  join buyers b on b.id = e.buyer_id
  join garment_categories gc on gc.code = e.category_code
  left join profiles p on p.id = e.owner_id;

create or replace view v_quotation_summary with (security_invoker = on) as
select q.*, e.enquiry_no, e.style_name, e.category_code, e.required_delivery, e.target_price_usd, b.name as buyer_name, b.code as buyer_code,
       cs.version as costing_version, cs.commission_pct, cs.fx_rate, cs.total_cost_inr,
       (select count(*) from negotiation_events n where n.quotation_id = q.id) as negotiation_events,
       (select so.id from sales_orders so where so.quotation_id = q.id limit 1) as sales_order_id,
       (select so.order_no from sales_orders so where so.quotation_id = q.id limit 1) as order_no,
       (select count(*) from approvals a where a.entity_type = 'quotation' and a.entity_id = q.id and a.status = 'pending') as pending_approvals,
       q.valid_until < current_date and q.status in ('approved','sent') as is_expired
  from quotations q
  join enquiries e on e.id = q.enquiry_id
  join buyers b on b.id = q.buyer_id
  join costing_sheets cs on cs.id = q.costing_sheet_id;

create or replace view v_approval_inbox with (security_invoker = on) as
select a.*, r.description as rule_description, rp.full_name as requested_by_name, dp.full_name as decided_by_name,
       case a.entity_type
         when 'quotation' then (select q.quote_no || ' r' || q.revision_no from quotations q where q.id = a.entity_id)
         when 'sales_order' then (select so.order_no from sales_orders so where so.id = a.entity_id)
         when 'amendment' then (select am.amendment_no from order_amendments am where am.id = a.entity_id)
         when 'allocation' then (select so.order_no from allocation_runs ar join sales_orders so on so.id = ar.sales_order_id where ar.id = a.entity_id)
       end as entity_ref,
       case a.entity_type
         when 'quotation' then (select b.name from quotations q join buyers b on b.id = q.buyer_id where q.id = a.entity_id)
         when 'sales_order' then (select b.name from sales_orders so join buyers b on b.id = so.buyer_id where so.id = a.entity_id)
         when 'amendment' then (select b.name from order_amendments am join sales_orders so on so.id = am.sales_order_id join buyers b on b.id = so.buyer_id where am.id = a.entity_id)
         when 'allocation' then (select b.name from allocation_runs ar join sales_orders so on so.id = ar.sales_order_id join buyers b on b.id = so.buyer_id where ar.id = a.entity_id)
       end as buyer_name,
       case a.entity_type
         when 'quotation' then a.entity_id
         when 'sales_order' then a.entity_id
         when 'amendment' then (select am.sales_order_id from order_amendments am where am.id = a.entity_id)
         when 'allocation' then (select ar.sales_order_id from allocation_runs ar where ar.id = a.entity_id)
       end as link_id
  from approvals a
  join approval_rules r on r.code = a.rule_code
  left join profiles rp on rp.id = a.requested_by
  left join profiles dp on dp.id = a.decided_by;

create or replace view v_factory_week_load with (security_invoker = on) as
select c.factory_id, f.code as factory_code, f.name as factory_name, c.week_start, c.available_minutes, c.committed_minutes,
       greatest(c.available_minutes - c.committed_minutes, 0) as free_minutes,
       case when c.available_minutes > 0 then round(c.committed_minutes / c.available_minutes * 100, 1) end as load_pct, c.as_of
  from factory_capacity_snapshots c join factories f on f.id = c.factory_id;

create or replace view v_material_position with (security_invoker = on) as
select m.*, gc.name as category_name, col.name as colour_name,
       coalesce(s.on_hand, 0) as on_hand, coalesce(s.allocated, 0) as allocated, greatest(coalesce(s.on_hand, 0) - coalesce(s.allocated, 0), 0) as free_stock,
       s.as_of as stock_as_of,
       (select coalesce(sum(ps.quantity), 0) from procurement_status ps where ps.material_id = m.id and ps.status in ('planned','ordered','in_transit','delayed')) as incoming_qty,
       (select min(ps.eta) from procurement_status ps where ps.material_id = m.id and ps.status in ('planned','ordered','in_transit','delayed')) as next_eta
  from materials m
  left join garment_categories gc on gc.code = m.category_code
  left join colours col on col.id = m.colour_id
  left join lateral (
    select sum(x.on_hand) on_hand, sum(x.allocated) allocated, max(x.as_of) as_of
      from (select distinct on (coalesce(y.factory_id::text, 'central')) y.* from material_stock_snapshots y where y.material_id = m.id
             order by coalesce(y.factory_id::text, 'central'), y.as_of desc) x
  ) s on true;

-- Latest stock per material per location (factory store or central)
create or replace view v_material_stock_by_location with (security_invoker = on) as
select distinct on (x.material_id, coalesce(x.factory_id::text, 'central'))
       x.material_id, m.code as material_code, x.factory_id, f.code as factory_code, x.on_hand, x.allocated,
       greatest(x.on_hand - x.allocated, 0) as free_stock, x.as_of
  from material_stock_snapshots x join materials m on m.id = x.material_id left join factories f on f.id = x.factory_id
 order by x.material_id, coalesce(x.factory_id::text, 'central'), x.as_of desc;

create or replace view v_risk_summary with (security_invoker = on) as
select r.*, so.order_no, so.buyer_id, b.name as buyer_name, so.ex_factory_date, p.full_name as raised_by_name,
       (select count(*) from risk_mitigations rm where rm.risk_id = r.id) as mitigations,
       (select count(*) from escalations e where e.risk_id = r.id) as escalations
  from risks r join sales_orders so on so.id = r.sales_order_id join buyers b on b.id = so.buyer_id
  left join profiles p on p.id = r.raised_by;

create or replace view v_escalation_summary with (security_invoker = on) as
select e.*, so.order_no, b.name as buyer_name, d.name as department_name, p.full_name as raised_by_name, r.risk_no, r.title as risk_title,
       (select count(*) from escalation_messages m where m.escalation_id = e.id) as messages,
       (select max(m.created_at) from escalation_messages m where m.escalation_id = e.id) as last_message_at,
       e.status <> 'resolved' and e.expected_resolution_date < current_date as is_overdue,
       case when e.resolved_at is not null then round(extract(epoch from e.resolved_at - e.raised_at) / 86400.0, 1) end as days_to_resolve
  from escalations e
  join sales_orders so on so.id = e.sales_order_id
  join buyers b on b.id = so.buyer_id
  join departments d on d.code = e.to_department
  left join profiles p on p.id = e.raised_by
  left join risks r on r.id = e.risk_id;

create or replace view v_integration_status with (security_invoker = on) as
select s.*, d.module,
       (select count(*) from integration_events e where e.source_code = s.code and e.direction = 'inbound') as inbound_events,
       (select count(*) from integration_events e where e.source_code = s.code and e.direction = 'outbound') as outbound_events,
       (select count(*) from integration_events e where e.source_code = s.code and e.sync_status = 'failed') as failed_events,
       (select max(e.received_at) from integration_events e where e.source_code = s.code) as last_event_at
  from integration_sources s join departments d on d.code = s.code;

create or replace view v_audit with (security_invoker = on) as
select a.*,
       case a.table_name
         when 'sales_orders' then coalesce(a.new_data ->> 'order_no', a.old_data ->> 'order_no')
         when 'quotations' then coalesce(a.new_data ->> 'quote_no', a.old_data ->> 'quote_no') || ' r' || coalesce(a.new_data ->> 'revision_no', a.old_data ->> 'revision_no')
         when 'enquiries' then coalesce(a.new_data ->> 'enquiry_no', a.old_data ->> 'enquiry_no')
         when 'order_amendments' then coalesce(a.new_data ->> 'amendment_no', a.old_data ->> 'amendment_no')
         when 'escalations' then coalesce(a.new_data ->> 'esc_no', a.old_data ->> 'esc_no')
         when 'risks' then coalesce(a.new_data ->> 'risk_no', a.old_data ->> 'risk_no')
         when 'buyers' then coalesce(a.new_data ->> 'name', a.old_data ->> 'name')
         else null end as entity_label,
       coalesce(a.new_data ->> 'sales_order_id', a.old_data ->> 'sales_order_id',
                case when a.table_name = 'sales_orders' then a.row_id end) as sales_order_id
  from audit_logs a;

create or replace view v_factory_commitments with (security_invoker = on) as
select c.*, coalesce(so.order_no, c.external_ref) as order_no, so.ex_factory_date, so.status as order_status
  from factory_commitments c left join sales_orders so on so.id = c.sales_order_id;

-- Styles a factory has already been allocated (used to detect style changeovers)
create or replace view v_factory_known_styles with (security_invoker = on) as
select distinct a.factory_id, s.style_id
  from order_allocations a join order_specs s on s.sales_order_id = a.sales_order_id
 where a.status in ('confirmed','sent_to_ppc');
