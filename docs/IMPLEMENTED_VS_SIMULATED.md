# Implemented vs simulated

## Implemented and working (verified by automated tests and/or in-browser walkthrough)

| Area | What is real |
|---|---|
| Database | Full PostgreSQL schema (40+ tables, FKs, checks), views, PL/pgSQL business functions, audit trigger. Runs in the browser via PGlite; the same SQL is written for Supabase. |
| Auth & roles | Six roles (Sales Executive, Sales Manager, Head of Sales, Sales Administrator, PPC/Production, Finance) with a configurable page/action permission matrix, record-level guards, row-level security on reads, role-based navigation and a Users & roles screen. Enforced **in the database**; see `ACCESS_CONTROL.md` for what is enforced vs UI-only. Embedded mode uses passwordless demo sign-in. |
| Buyers | Create/edit with validation, contacts, preferences, terms & credit view, order history, profitability, amendments, performance KPIs. |
| Enquiries & quotations | Enquiry registration with colour/size ratio validation, versioned costing sheets (component editor, live formula), quotation revisions, negotiation log, margin-floor approvals, sent/accepted/rejected, conversion to sales order. |
| Sales orders | PO registration (direct) and conversion; colour × size matrix as variant rows; specs; documents (metadata); approvals (acceptance, high value, credit); hold/release; amendments and cancellations with before/after snapshots, approval, version bump; audit trail. |
| Feasibility engine | 7 deterministic checks, decision table with primary recommendation + alternatives and reasons, saved with full rule trace, user decision recorded. |
| Change simulator | Quantity, dates, colour/size ratios, SAM/GSM/trims, price → recomputed materials, SAH, load, completion, slack, cost, margin, on-time probability, displaced commitments; submit as amendment. |
| Allocation | Hard filters, six weighted criteria (adjustable), single-factory recommendation or LP split, manual quantities, override with reason → approval, proposal event to PPC. |
| Control tower | Planned vs forecast vs actual milestones with timeline, projected ex-factory, risk levels, rule-based risk detection, mitigations, closure. |
| Escalations | Raise → send → acknowledge → in progress → resolve (+ reopen) with two-way thread, expected resolution date, overdue tracking, outbound/inbound events. Department users (PPC/Production, Finance) respond from their *Department inbox*. |
| Integration layer | Event store, sync runs, ingestion with safe failure, outbound events, department notifications, contracts. Department data shown where it is used (inventory & procurement in feasibility and order details, PPC capacity in feasibility and allocation, production/quality/logistics in the Control Tower, finance in buyer and order details) with source department and last update. Administrator-only *Integration health* page. |
| Reports | Buyer revenue, profitability, payment behaviour, amendments & cancellations, OTD, ageing, factory allocation, sales performance; filters; CSV export. |
| Data provenance | `data_sources` + `research_parameters` tables and `DATA_SOURCES.md`. The in-app Data Sources page and provenance badges were removed at the user's request. |
| Audit | Every change with user, role, calling action, before/after values; approvals/rejections; protected against update/delete; Audit log page with filters and export. |
| UI | Shared design system (tokens, panels, buttons, tables with search/filter/sort/pagination/bulk actions/sticky headers, empty/loading/error states), collapsible sidebar, breadcrumbs, global search (Ctrl K), notifications, account menu; order master–detail with ten tabs; responsive to phone width. |

## Simulated

The app no longer labels data as simulated, researched or planned (user request); this document and
`DATA_SOURCES.md` are where that classification lives. Only the administrator-only *Integration health* page
shows the endpoint type of each connection.

| Item | How it is simulated |
|---|---|
| CRM, Inventory, Procurement, PPC, Production, Quality, Warehouse & Logistics, Finance | `sim://` endpoints in `src/integrations/simulators.ts` generate events from current state; stored with `is_simulated = true`. No live ERP connection exists. |
| Department responses to escalations | Given by the PPC/Production and Finance demo accounts in their Department inbox (no external system). |
| Buyers, people, factories, styles, orders, invoices, stock, POs, capacity | Fictional sample data from `scripts/build-seed.ts`. |
| Factory efficiency baselines | Real public data (UCI) used as proxy profiles — not real factory history. |

## Not implemented / deviations from the plan

- **Supabase mode is untested.** The adapter, RLS migration (`0007_rls_supabase.sql`), `0008`/`0009` and Supabase Auth sign-in are written, but no Supabase project was available, so they were not run. In particular the 0008 read policies target the embedded reader role `ow_app`; in Supabase the `authenticated` role is governed by the 0007 policies and needs to be checked.
- **Embedded mode enforcement lives in the browser.** Permissions are enforced inside PostgreSQL, but that database runs in the user's browser; real separation requires a server database (Supabase mode).
- **Commercial values hidden from PPC in the UI only** (unit prices of visible orders remain readable in the database).
- **No Supabase Edge Functions.** Transactional business logic is server-side (PL/pgSQL RPCs, in both modes). The decision engines (feasibility, simulator, allocation, probability) are pure TypeScript executed in the client in both modes; they persist results through RPCs. Moving them to Edge Functions would need a Deno build of `src/domain`.
- **Documents** are metadata/references only (no file storage).
- **Online Retail II** dataset was evaluated and not used (not representative; download interrupted).
- **First load in the browser** builds the database from SQL (≈10–20 s in the browser pane observed; ≈3 s in Node). Subsequent loads reuse IndexedDB.
- **Production line management, PPC scheduling, finance postings** are intentionally out of scope (other modules).
- Presentation (PowerPoint) not created, as instructed.
