-- 0009: expose the acting user's role on the audit view.
-- v_audit was created (0006) with `a.*` before audit_logs.actor_role existed (added in 0008), and Postgres
-- expands `*` when a view is created, so the view is rebuilt with an explicit column list.
-- Stored audit rows are never modified.
drop view if exists v_audit;

create view v_audit with (security_invoker = on) as
select a.id, a.table_name, a.row_id, a.action, a.changed_fields, a.old_data, a.new_data, a.actor_id, a.actor_name,
       -- role at the time of the change; entries recorded before roles were captured show the actor's current role
       coalesce(a.actor_role, (select string_agg(r.name, ', ' order by r.name) from user_roles ur join roles r on r.code = ur.role_code
                                where ur.user_id = a.actor_id)) as actor_role,
       a.context, a.at,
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

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'ow_app') then execute 'grant select on v_audit to ow_app'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'grant select on v_audit to authenticated'; end if;
end $$;
