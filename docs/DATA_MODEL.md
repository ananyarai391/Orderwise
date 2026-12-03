# Data model

PostgreSQL schema in `supabase/migrations/0001–0004`. All business keys are UUIDs; human document numbers
(`SO-2026-0001`, `QT-…`, `ENQ-…`, `AM-…`, `RK-…`, `ESC-…`) come from `next_doc_no()`.
The **sales order** is the central record; the colour × size matrix is stored as structured rows in
`sales_order_variants` (one row per order × style × colour × size), never as text.

```mermaid
erDiagram
  buyers ||--o{ buyer_contacts : has
  buyers ||--o{ buyer_preferences : has
  buyers ||--o{ buyer_credit_snapshots : "Finance feed"
  buyers ||--o{ payment_references : "Finance feed"
  buyers ||--o{ enquiries : raises
  payment_terms ||--o{ buyers : ""
  enquiries ||--o{ enquiry_colours : ratio
  enquiries ||--o{ enquiry_size_ratios : ratio
  enquiries ||--o{ costing_sheets : "versions"
  costing_sheets ||--o{ costing_components : lines
  enquiries ||--o{ quotations : "revisions"
  quotations ||--o{ negotiation_events : log
  quotations ||--o| sales_orders : "converted to"
  buyers ||--o{ sales_orders : places
  sales_orders ||--o{ sales_order_variants : "colour x size"
  sales_orders ||--o{ order_specs : "per style"
  sales_orders ||--o{ order_documents : refs
  sales_orders ||--o{ order_amendments : changes
  order_amendments ||--o{ amendment_variant_changes : detail
  sales_orders ||--o{ feasibility_assessments : assessed
  sales_orders ||--o{ allocation_runs : runs
  allocation_runs ||--o{ order_allocations : lines
  factories ||--o{ order_allocations : ""
  factories ||--o{ factory_capabilities : ""
  factories ||--o{ factory_capacity_snapshots : "PPC feed"
  factories ||--o{ factory_commitments : "PPC feed"
  materials ||--o{ material_stock_snapshots : "Inventory feed"
  materials ||--o{ procurement_status : "Procurement feed"
  sales_orders ||--o{ order_milestones : tracks
  milestone_types ||--o{ order_milestones : ""
  sales_orders ||--o{ risks : has
  risks ||--o{ risk_mitigations : ""
  risks ||--o{ escalations : escalated
  escalations ||--o{ escalation_messages : thread
  departments ||--o{ escalations : receives
  integration_sources ||--o{ integration_events : ""
  sync_runs ||--o{ integration_events : ""
  approval_rules ||--o{ approvals : ""
  profiles ||--o{ user_roles : ""
  roles ||--o{ user_roles : ""
  styles ||--o{ sales_order_variants : ""
  colours ||--o{ sales_order_variants : ""
  sizes ||--o{ sales_order_variants : ""
```

## Tables by area

| Area | Tables |
|---|---|
| Identity & governance | `roles`, `profiles`, `user_roles`, `permissions`, `role_permissions`, `rpc_permissions` (0008), `approval_rules`, `approvals` (generic: entity_type + entity_id), `audit_logs` (+ `actor_role`, 0008), `doc_sequences` |
| Provenance | `data_sources`, `research_parameters` (classification: real / research / calculated / simulated / assumption) |
| Reference | `payment_terms`, `fx_rates`, `garment_categories` (SAM, consumption geometry, fabric rate), `sizes` (grading factor), `colours` (dye uplift), `factories`, `factory_capabilities`, `materials`, `departments`, `milestone_types` |
| Buyers | `buyers`, `buyer_contacts`, `buyer_preferences`, `buyer_credit_snapshots`*, `payment_references`* |
| Pre-order | `styles`, `enquiries`, `enquiry_colours`, `enquiry_size_ratios`, `costing_sheets`, `costing_components`, `quotations` (revision_no + parent), `negotiation_events` |
| Orders | `sales_orders`, `sales_order_variants`, `order_specs` (SAM, fabric/pc, CM, cost/pc), `order_documents`, `order_amendments` (before/after/impact JSONB, versions), `amendment_variant_changes` |
| Decision | `factory_capacity_snapshots`*, `factory_commitments`*, `material_stock_snapshots`*, `procurement_status`*, `feasibility_assessments` (inputs, 7 checks, recommendation, alternatives — full rule trace), `allocation_runs`, `order_allocations` |
| Monitoring | `order_milestones`, `risks`, `risk_mitigations`, `escalations`, `escalation_messages`, `department_notifications` |
| Integration | `integration_sources`, `integration_events` (direction, source_reference, payload, occurred/received/processed, sync_status, is_simulated), `sync_runs` |

\* populated by the integration layer (simulated feeds).

## Views (read models — `0006_views.sql`)

`v_order_summary` (incl. projected slip and risk level), `v_milestones` (slip days), `v_order_slip`, `v_order_variants`,
`v_buyer_summary` (credit exposure, OTD, margin, payment behaviour), `v_enquiry_summary`, `v_quotation_summary`,
`v_approval_inbox`, `v_factory_week_load`, `v_factory_commitments`, `v_factory_known_styles`, `v_material_position`,
`v_material_stock_by_location`, `v_risk_summary`, `v_escalation_summary`, `v_integration_status`, `v_audit`.
All are `security_invoker` so Supabase RLS applies.

## Server-side functions (`0005_functions.sql`)

All RPCs take one `jsonb` argument and return `jsonb`, so the identical call works via `supabase.rpc(name, { p })`
and the embedded adapter. Key functions: `upsert_buyer`, `save_enquiry`, `set_enquiry_status`, `save_costing_sheet`
(recomputes totals from components), `create_quotation` (revisions, approval rules), `set_quotation_status`,
`add_negotiation_event`, `convert_quotation_to_order` (largest-remainder matrix), `save_sales_order`,
`submit_sales_order`, `decide_approval` (role rank, no self-approval, side effects), `request_amendment`,
`apply_amendment` (version bump, re-plan milestones, stale feasibility, PPC event), `save_feasibility_assessment`,
`record_feasibility_decision`, `save_allocation` (override → approval), `plan_milestones`, `update_milestone`,
`raise_risk` (de-duplicated by rule), `raise_escalation`, `send_escalation`, `escalation_update` (two-way),
`ingest_event` / `apply_inbound` (integration), `start_sync_run` / `finish_sync_run`, `get_credit_exposure`.
A generic trigger writes `audit_logs` for every business table with the acting user and the call path.

## Access control objects (`0008_rbac.sql`, `0009_audit_view_role.sql`)

Permission tables (`permissions`, `role_permissions`, `rpc_permissions`), helper functions (`app_can`,
`user_departments`, `is_order_assigned`, `can_view_order`, …), guard triggers on orders, milestones, approvals,
feasibility assessments and escalations, audit protection triggers, the restricted reader role `ow_app` with
row-level security policies, and views `v_my_permissions`, `v_source_freshness` and the rebuilt `v_audit`.
Details and the full list: `ACCESS_CONTROL.md` §6.

