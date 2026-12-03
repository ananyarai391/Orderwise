# Access control (roles, permissions, enforcement)

Introduced by `supabase/migrations/0008_rbac.sql` (and `0009_audit_view_role.sql`). Both are applied as **incremental
upgrades** in embedded mode: existing databases keep their records; each upgrade is recorded in `_orderwise_meta`
(`upgrade:<name>`) and runs once.

## 1. Roles and demo accounts

| Role (code) | Demo account(s) | Purpose |
|---|---|---|
| Sales Executive (`merchandiser`) | Priya Raman, Arjun Mehta | Enquiries, costing, quotations, orders, amendments, feasibility, simulation, allocation proposals, risks and escalations for **their own / assigned** orders |
| Sales Manager (`sales_manager`) | Kavita Nair | Everything a Sales Executive can, on **all** orders; approves/rejects; overrides feasibility and allocation; reports |
| Head of Sales (`head_of_sales`) | Rohan Kapoor | Same permission set as Sales Manager, plus higher approval authority (high value, credit breach, cancellations, critical margins) |
| Sales Administrator (`admin`) | Vikram Das | Buyer master, users & roles, settings, integration health, audit log; read access to sales records; no approvals |
| PPC / Production User (`ppc_production`) | Anita Joshi (PPC Planner), Manoj Kumar (Production Manager) | Orders allocated to their factories / escalated to their departments; production milestones; responds to PPC, Production, Procurement, Quality, Warehouse & Logistics and Inventory escalations; **no** commercial values, prices, buyers or approvals |
| Finance User (`finance`) | Meera Iyer (Finance Controller) | Buyer credit limits/status, payment status, commercial values, reports; responds to Finance escalations; **cannot** change quantities, production data or approvals |

The earlier read-only `management` role was retired; its user (Meera Iyer) became the Finance demo account.
Embedded sign-in is passwordless (demo); the account menu in the top bar switches between demo accounts.

## 2. Permission catalogue

Actions: View, Create, Edit, Delete, Approve, Reject, Override, Export — expressed as `<area>.<action>` codes in
the `permissions` table.

| Area | Codes |
|---|---|
| Dashboard | `dashboard.view` |
| Buyers & credit | `buyers.view` `buyers.create` `buyers.edit` `buyers.export` · `credit.view` `credit.edit` |
| Enquiries / Quotations | `enquiries.view/create/edit/export` · `quotations.view/create/edit/export` |
| Sales orders | `orders.view` `orders.view_all` `orders.view_commercial` `orders.create` `orders.edit` `orders.edit_all` `orders.delete` `orders.export` |
| Approvals | `approvals.view` `approvals.approve` `approvals.reject` |
| Feasibility / Simulator / Allocation | `feasibility.view/create/override` · `simulator.view` · `allocation.view/create/override` |
| Monitoring | `control_tower.view` · `milestones.edit` (all milestones) · `milestones.production` (production-side milestones only) · `risks.create` `risks.resolve` · `escalations.view` `escalations.view_all` `escalations.create` `escalations.respond` |
| Reports | `reports.view` `reports.export` |
| Administration | `audit.view` `audit.export` · `users.manage` · `settings.edit` · `integrations.view` `integrations.manage` |

### Default role matrix

| Permission group | Sales Exec | Sales Mgr / Head | Sales Admin | PPC / Prod | Finance |
|---|---|---|---|---|---|
| Dashboard | ✓ | ✓ | ✓ | — | ✓ |
| Buyers view / export | view | view, export | view, create, edit, export | — | view, export |
| Credit | view | view | view | — | view, **edit** |
| Enquiries, quotations | view, create, edit, export | same | view | — | — |
| Orders view | all | all | all | **assigned only** | all |
| Order commercial values | ✓ | ✓ | ✓ | — | ✓ |
| Orders create / edit / delete draft | own/assigned | all (`edit_all`) | — | — | — |
| Approvals | view | view, **approve, reject** | view | — | — |
| Feasibility, allocation | view, create | + **override** | — | — | — |
| Simulator | ✓ | ✓ | — | — | — |
| Control tower | ✓ | ✓ | — | ✓ | — |
| Milestones | all | all | — | production-side | — |
| Risks | create, resolve | create, resolve | — | resolve | — |
| Escalations | view all, create | view all, create | — | view, **respond** (own departments) | view, **respond** (Finance) |
| Reports | — | view, export | — | — | view, export |
| Audit log | — | — | view, export | — | — |
| Users & roles, settings, integration health | — | — | ✓ | — | — |

The matrix is **configurable** on *Users & roles → Roles & permissions* (`admin_set_role_permissions`); the
Sales Administrator role cannot remove its own `users.manage`/`audit.view`. Defaults are inserted only for roles
that have none, so an upgrade never overwrites an edited matrix.

## 3. Rules beyond the matrix (record level)

| Rule | Where enforced |
|---|---|
| Sales Executive may edit only orders they created or whose buyer they manage (`is_order_assigned`); `orders.edit_all` lifts this | trigger `trg_guard_order`, `trg_guard_milestone` |
| Nobody decides an approval they requested, or one for their own order, quotation or amendment | trigger `trg_guard_approval` |
| Approval authority by rank (Sales Manager < Head of Sales) and rule | `decide_approval` |
| A feasibility decision that differs from the engine's recommendation needs `feasibility.override` | trigger `trg_guard_feasibility_decision` |
| Allocation override applies directly with `allocation.override`, otherwise goes to approval | `save_allocation` |
| PPC/Production update only production-side milestones (production start, production, quality clearance, packing, dispatch ready) on orders they can see; actual dates only for production start and completion | `trg_guard_milestone` |
| Department users respond only to escalations addressed to their departments (`user_departments()`); response side (sales/department) derived from the role, not from the client | `escalation_update`, `trg_guard_escalation`, `trg_guard_escalation_message` |
| PPC sees only orders allocated to its factories or escalated to its departments (`can_view_order`) | row-level security on order tables |
| Integration-originated writes (`integration:*` context) require `integrations.manage` | `set_context` |
| Audit records cannot be updated, deleted or truncated | triggers `protect_audit_rows`, `protect_audit_truncate` |

## 4. How enforcement works (server-side vs UI)

1. **Every write** goes through a PL/pgSQL function. `set_context(name)` looks the function up in
   `rpc_permissions` and raises `42501` unless the signed-in, active user holds the permission
   (`app_can`). Functions run `SECURITY DEFINER`.
2. **Record-level guards** (triggers above) apply on top of action permissions, whichever function writes.
3. **Reads**: the app connects as the restricted role `ow_app` (`SET ROLE` after start-up). Row-level security
   policies (`ow_rbac_read`) filter orders and their child tables, pre-order commercial tables (enquiries,
   quotations, costing), credit and payment tables, audit logs, integration events/sync runs, escalations,
   escalation messages and department notifications.
4. **Navigation and buttons** are derived from `v_my_permissions`; hidden items are a convenience, not the control.
   Opening a URL without permission shows *You don't have access to this page*, and the database would refuse
   the data/action anyway.

### Enforced in the database vs UI-only

| Behaviour | Status |
|---|---|
| All action permissions, approval restrictions, record-level edit rules, escalation side, audit protection | **Enforced** (database) |
| Row visibility for PPC (assigned orders), audit logs (auditors), integration logs (admins), credit/payments, enquiries/quotations | **Enforced** (RLS) |
| Hiding unit prices, order value, margin and penalty amounts from PPC on orders it may see | **UI-only.** Variant rows of a visible order (including `unit_price_usd`) remain readable through RLS; column-level hiding would need separate views/column grants |
| Page access when typing a URL | UI guard + database (data simply does not load / actions fail) |

## 5. Audit

`audit_logs` now records `actor_role` alongside user, action (calling function), table, row, before/after JSON
and timestamp, for business tables plus credit snapshots, payments, profiles, user roles, role permissions and
parameters. Approvals and rejections are audited as changes to `approvals`. The *Audit log* page filters by date,
user, role, record type and change type (including "Approvals & rejections"), searches, and exports CSV;
each order shows its own *Audit history* tab to users with `audit.view`.

## 6. Affected database objects

- **New tables:** `permissions`, `role_permissions`, `rpc_permissions`.
- **Altered:** `roles` (new roles/labels), `profiles` and `user_roles` (new demo users, Finance role),
  `buyers` (sample-data notes cleared), `audit_logs` (+`actor_role`); guard and audit triggers added on orders,
  milestones, approvals, feasibility assessments, escalations, escalation messages and finance tables; row-level
  security enabled on the tables listed in §4.
- **New functions:** `app_can`, `user_departments`, `app_user_roles_label`, `is_order_assigned`, `can_view_order`,
  `app_in_context`, `guard_active`, `update_buyer_credit`, `update_payment_status`, `delete_draft_order`,
  `admin_save_user`, `admin_set_role_permissions`, `admin_update_setting`; redefined `require_writer`,
  `set_context`, `save_allocation`, `escalation_update`, `complete_mitigation`, `start_sync_run`,
  `finish_sync_run`, `mark_notification_read`, `get_credit_exposure`, `trg_audit`.
- **New views:** `v_my_permissions`, `v_source_freshness`; `v_audit` rebuilt (0009) to include the role.
- **Role:** `ow_app` (restricted reader) with RLS policies `ow_rbac_read`.

## 7. Limitations

- **Embedded mode runs the database in the user's browser.** Enforcement is inside PostgreSQL, but a technically
  skilled user controls that browser and could open the database directly. Real separation needs Supabase mode
  (database on a server, Supabase Auth). Supabase mode (`0007` + `0008`) is written but **untested**.
- Demo sign-in is passwordless.
- Commercial values hidden from PPC in the UI only (see table above).
- The role list is fixed in SQL; permissions per role are configurable in the app, new roles are not.
