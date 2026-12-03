# ORDERWISE — Workflow & Product Design (Phase 1)

ORDERWISE is the **Sales & Order Management** module of an apparel-export ERP for an Indian manufacturer
(costing in INR, buyer quotes in USD FOB). It owns the commercial record of every order. Other ERP modules
(CRM, Inventory, Procurement, PPC, Production, Quality, Warehouse & Logistics, Finance) are *not* built here;
they are reached through the integration layer (see `INTEGRATION.md`), which in this build uses clearly
labelled **simulated** endpoints.

## 1. User roles

| Role (code) | Who | Can do | Approves |
|---|---|---|---|
| Sales Executive (`merchandiser`) | Account merchandisers | Enquiries, costing sheets, quotations, buyer POs, sales orders, amendments; feasibility, simulator, allocation proposals; risks and escalations — edits limited to own/assigned orders | — (cannot approve own work) |
| Sales Manager (`sales_manager`) | Team lead | Everything a Sales Executive can, on all orders; feasibility and allocation overrides; reports | Quotations below margin floor (12 %); order acceptance; allocation overrides; amendments |
| Head of Sales (`head_of_sales`) | Commercial head | As Sales Manager | Orders > USD 250 k, credit-limit breaches, all cancellations, quotations below 8 % margin |
| Sales Administrator (`admin`) | ERP / sales admin | Buyer master, users and roles, permission matrix, settings, integration health, audit log | — |
| PPC / Production (`ppc_production`) | Planners, production managers | Assigned orders, production-side milestones, responding to PPC, Production, Procurement, Quality, Warehouse & Logistics and Inventory escalations; no commercial data | — |
| Finance (`finance`) | Finance controller | Buyer credit and payment status, commercial values, reports, responding to Finance escalations; no quantity/production changes | — |

The full permission matrix and how each rule is enforced are in `ACCESS_CONTROL.md`.

Escalations are two-way: Sales raises and sends; the receiving department acknowledges, replies, commits to an
expected resolution date and moves the status (raised → sent → acknowledged → in progress → resolved). The thread
and status history are visible in the order (*Risk & communication*) and in the Control Tower.

## 2. Sales workflow

```mermaid
flowchart LR
  E[Enquiry<br/>style · qty · colours · size ratio · delivery] --> C[Costing sheet<br/>fabric · trims · CM · overheads]
  C --> Q[Quotation rev 0..n<br/>FOB USD · margin]
  Q -->|negotiation log| Q
  Q -->|margin < floor| QA{Approval}
  QA --> QS[Quotation sent / accepted]
  Q --> QS
  QS --> PO[Buyer PO registration]
  PO --> SO[Sales Order<br/>colour × size variants]
  SO --> F[Feasibility assessment<br/>7 checks → recommendation]
  F --> OA{Order acceptance approval}
  OA --> AL[Factory allocation proposal → PPC]
  AL --> M[Milestones planned<br/>backward from ex-factory]
  M --> CT[Control Tower<br/>planned vs actual]
  CT --> R[Risk] --> ES[Escalation → department]
  ES -->|two-way thread| ES
  ES --> RS[Resolved]
  SO --> AM[Amendment / cancellation<br/>impact simulation] --> AA{Approval} --> SO
```

### Status models
- **Enquiry:** `new → costing → quoted → won | lost | dropped`
- **Quotation:** `draft → pending_approval → approved → sent → accepted | rejected | superseded`
- **Sales order:** `draft → pending_approval → confirmed → in_production → shipped → closed`, plus `on_hold`, `cancelled`
- **Amendment:** `draft → pending_approval → approved (applied) | rejected`
- **Allocation:** `proposed → confirmed | overridden → sent_to_ppc`
- **Escalation:** `raised → sent → acknowledged → in_progress → resolved` (+ `reopened`)
- **Approval:** `pending → approved | rejected`

### Approval rules (table `approval_rules`, evaluated in SQL)
| Code | Entity | Condition | Required role |
|---|---|---|---|
| `Q_MARGIN_LOW` | quotation | margin < 12 % | sales_manager |
| `Q_MARGIN_CRIT` | quotation | margin < 8 % | head_of_sales |
| `SO_ACCEPT` | sales_order | every new order | sales_manager |
| `SO_HIGH_VALUE` | sales_order | value > USD 250 000 | head_of_sales |
| `SO_CREDIT` | sales_order | exposure after order > credit limit | head_of_sales |
| `AM_CHANGE` | amendment | any change amendment | sales_manager |
| `AM_CANCEL` | amendment | cancellation | head_of_sales |
| `AL_OVERRIDE` | allocation | user overrides recommended factory | sales_manager |

Approvers cannot approve their own requests (enforced in `decide_approval`).

## 3. Screens

| Area | Route | Purpose |
|---|---|---|
| Dashboard | `/` | Order book, status counts, enquiries/quotes pending, approvals, OTD, alerts, buyer & factory summaries |
| Buyers | `/buyers`, `/buyers/:id` | Profiles, contacts, terms & credit, preferences, history, profitability, amendments, KPIs |
| Enquiries | `/enquiries`, `/enquiries/:id` | Register & manage enquiries, launch costing |
| Quotations | `/quotations`, `/quotations/:id` | Costing sheet, revisions, negotiation, approval, convert to order |
| Sales orders | `/orders`, `/orders/:id` | PO registration, colour×size matrix, docs, amendments, audit |
| Approvals | `/approvals` | Inbox for the signed-in role |
| Feasibility | `/feasibility` | Run/inspect assessments with explained recommendation |
| Change simulator | `/simulator` | What-if on qty/date/ratios/spec; before vs after; submit as amendment |
| Allocation | `/allocation` | Compare factories, weighted score, split, override |
| Control Tower | `/control-tower` | Milestones, delays, risk severity, escalations |
| Escalations | `/escalations` | Cross-module risk communication tracker |
| Reports | `/reports` | Buyer intelligence & sales reports |
| Integrations | `/integrations` | Source status, event log, simulated sync |
| Data sources | `/data-sources` | Provenance of every dataset & assumption |
| Audit log | `/audit` | Every important action |

## 4. Data dependencies

| Feature | Needs (owner module) |
|---|---|
| Buyer credit check | Credit limit, outstanding, overdue (**Finance**, simulated) |
| Enquiries | Buyer & enquiry leads (**CRM**, simulated) |
| Material check | Stock on hand (**Inventory**), PO ETAs (**Procurement**) — simulated |
| Capacity check | Weekly available & committed minutes per factory (**PPC**) — simulated |
| Efficiency | Factory historical efficiency — baseline derived from UCI garment productivity dataset (real, public) |
| Control Tower | WIP/output (**Production**), inspection (**Quality**), packing/dispatch (**Warehouse & Logistics**) — simulated |
| Delivery risk | Shipping delay distribution — derived from DataCo supply-chain dataset (real, public) |
| Costing defaults | SAM per category, fabric formula — research-derived (see `DATA_SOURCES.md`) |
