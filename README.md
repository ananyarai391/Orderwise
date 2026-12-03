# ORDERWISE — Sales & Order Management ERP module (apparel export)

ORDERWISE is the Sales & Order Management module of an apparel-export ERP for an Indian garment manufacturer
(costing in INR, buyer quotations in USD FOB). It covers buyers, enquiries, costing, quotations, sales orders
with colour × size variants, approvals, an order feasibility engine, a change-impact simulator, multi-factory
allocation, an order control tower with cross-module escalations, and buyer intelligence reports.

Other ERP modules (CRM, Inventory, Procurement, PPC, Production, Quality, Warehouse & Logistics, Finance) are **not**
built; ORDERWISE talks to them through an integration layer whose endpoints are **simulated** in this build.

## Quick start (embedded mode — no server needed)

Requirements: Node.js 20+ (tested on Node 24).

```powershell
npm install
```
```powershell
npm run dev
```

Open http://localhost:5173 and pick a demo account. On first load the app creates a real PostgreSQL database in the
browser (PGlite, persisted in IndexedDB) by running `supabase/migrations/0001–0006` and `supabase/seed.sql`, then
the incremental upgrades `0008_rbac.sql` and `0009_audit_view_role.sql`. Upgrades are applied once and keep existing
records. The Sales Administrator can rebuild the initial data from the account menu (*Reset to initial data*).

| Demo account | Role | Main rights |
|---|---|---|
| Priya Raman, Arjun Mehta | Sales Executive | Enquiries, costing, quotations, orders, amendments, feasibility, simulator, allocation proposals, risks and escalations — edits limited to own/assigned orders; cannot approve |
| Kavita Nair | Sales Manager | All orders; approve/reject; feasibility and allocation overrides; reports |
| Rohan Kapoor | Head of Sales | As Sales Manager, plus high-value, credit-breach and cancellation approvals |
| Vikram Das | Sales Administrator | Buyer master, users & roles, permission matrix, settings, integration health, audit log |
| Anita Joshi, Manoj Kumar | PPC / Production | Assigned orders, production milestones, department escalation inbox; no prices or approvals |
| Meera Iyer | Finance | Credit limits and payment status, commercial values, reports, Finance escalations; no quantity or production changes |

Switch accounts from the account menu in the top bar. Demo sign-in is passwordless. Roles, the permission matrix and
how each rule is enforced are documented in [docs/ACCESS_CONTROL.md](docs/ACCESS_CONTROL.md).

## Supabase mode

The same SQL runs on Supabase (PostgreSQL 15+). This path is implemented but **was not exercised** in this build
because no Supabase project was available.

1. Create a Supabase project. In the SQL editor run, in order: `supabase/migrations/0001_reference.sql` …
   `0006_views.sql`, then `supabase/seed.sql`, then `0007_rls_supabase.sql` (Auth linkage, RLS, `SECURITY DEFINER`
   RPCs), then `0008_rbac.sql` and `0009_audit_view_role.sql` (roles, permissions, guards, audit role).
2. Create users in Supabase Auth and assign roles, e.g. `insert into user_roles(user_id, role_code) values ('<auth uid>', 'merchandiser');`
   Role codes: `merchandiser` (Sales Executive), `sales_manager`, `head_of_sales`, `admin` (Sales Administrator),
   `ppc_production`, `finance`. Roles can also be assigned on *Users & roles* by a Sales Administrator.
3. Copy `.env.example` to `.env` and set `VITE_DATA_MODE=supabase`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.
4. `npm run dev` — the sign-in screen switches to email/password (Supabase Auth).

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Vite dev server |
| `npm run build` | Typecheck + production build |
| `npm test` | 36 engine unit tests, 19 end-to-end workflow tests and 13 role/permission tests against PGlite (68 total) |
| `npm run data:prep` | Clean the downloaded public datasets in `data/raw/` → `data/derived/*.json` |
| `npm run seed:build` | Regenerate `supabase/seed.sql` from reference data + derived datasets |

Raw datasets are not committed (`data/raw` is git-ignored). To reproduce `data/derived`, download the files listed in
`docs/DATA_SOURCES.md` into `data/raw/<dataset>/` and run `npm run data:prep`.

## Project layout

```
supabase/migrations/   0001–0006 schema, functions, views (both modes) · 0007 Supabase-only RLS/auth
                       0008 roles & permissions, guards, read policies, audit role · 0009 audit view
supabase/seed.sql      generated sample + research data (dates relative to current_date)
scripts/data-prep/     dataset cleaning & derivation (UCI garment productivity, DataCo)
scripts/build-seed.ts  seed generator (deterministic)
src/domain/            calculation engines — costing, consumption, capacity, probability, feasibility, impact, allocation, risk
src/db/                Db interface + PGlite and Supabase adapters
src/api/               loaders that build engine inputs from the database
src/integrations/      simulated departmental endpoints + event contracts
src/app/               shell: session & permissions, navigation, layout, global search, notifications
src/components/        design system (ui kit, data table)
src/features/          screens
tests/integration/     end-to-end workflow and role/permission tests
docs/                  workflow, data model, calculations, data sources, integration, implemented vs simulated, test report
```

## Documentation

- [docs/WORKFLOW.md](docs/WORKFLOW.md) — roles, workflow, status models, approval rules, screens, data dependencies
- [docs/ACCESS_CONTROL.md](docs/ACCESS_CONTROL.md) — roles, permission matrix, enforcement, audit, limitations
- [docs/DATA_MODEL.md](docs/DATA_MODEL.md) — schema and ER diagram
- [docs/CALCULATIONS.md](docs/CALCULATIONS.md) — every formula and decision rule
- [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md) — datasets, licences, cleaning, how used, limitations
- [docs/INTEGRATION.md](docs/INTEGRATION.md) — integration layer and event contracts
- [docs/IMPLEMENTED_VS_SIMULATED.md](docs/IMPLEMENTED_VS_SIMULATED.md) — what is real, what is simulated
- [docs/TEST_REPORT.md](docs/TEST_REPORT.md) — automated and manual verification results
