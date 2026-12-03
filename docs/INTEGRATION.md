# Integration layer

ORDERWISE does not duplicate other modules. It exchanges **events** with them:

```
 CRM ─┐  INV ─┐  PROC ─┐  PPC ─┐  PROD ─┐  QA ─┐  WHL ─┐  FIN ─┐        (simulated endpoints sim://…)
      └───────┴────────┴───────┴────────┴──────┴───────┴───────┘
                         inbound events
                               ▼
                 ingest_event(p)  ──►  integration_events (received → applied | failed)
                               │
                         apply_inbound()  ──► snapshots, milestones, enquiries, credit, payments
ORDERWISE actions ──► emit_outbound() ──► integration_events (sent) + department_notifications
```

Every event carries `source_code`, `event_type`, `source_reference` (the sender's id), `occurred_at`, `received_at`,
`processed_at`, `sync_status`, optional `error`, and `is_simulated`. Sync runs (`sync_runs`) group inbound events and
report ok / partial / failed. Unknown event types or unknown references fail **safely**: the event is stored with the
error and nothing else changes (demonstrated by "Send malformed test event" on the Integrations page and in the tests).

## Inbound contracts
| Event | Source | Payload | Effect |
|---|---|---|---|
| `crm.enquiry` | CRM | crm_ref, buyer_code, style_name, category_code, quantity, required_delivery, colours[{code, ratio_pct}], sizes[{size_code, ratio_pct}] | New enquiry (source crm); duplicate crm_ref ignored |
| `inventory.stock_level` | INV | material_code, factory_code?, on_hand, allocated | Stock snapshot by store |
| `procurement.po_status` | PROC | po_ref, material_code, quantity, eta, status, order_no?, reason? | PO upsert; received → material ready actual; delayed → forecast |
| `ppc.capacity_snapshot` | PPC | factory_code, week_start, available_minutes, committed_minutes | Weekly capacity |
| `milestone.forecast` | PPC/PROD/PROC | order_no, milestone_code, forecast_date, reason? | Milestone forecast |
| `production.output` | PROD | order_no, progress_pct, forecast_completion? | Progress; starts production; order → in_production |
| `quality.inspection` | QA | order_no, result, defects?, reinspection_days? | Pass → clearance; fail → forecast |
| `warehouse.packing` | WHL | order_no, packed_pct | Packing progress |
| `logistics.dispatch` | WHL | order_no, status ready/shipped, vessel?, etd? | Dispatch / shipment; order → shipped |
| `finance.credit_update` | FIN | buyer_code, credit_limit_usd, outstanding_usd, overdue_usd, credit_status | Credit snapshot |
| `finance.payment` | FIN | invoice_no, buyer_code, order_no?, invoice/due dates, amounts, status | Invoice/payment upsert |
| `escalation.response` | any dept | esc_no, status, message, author | Recorded by `escalation_update(as_department)` |

## Outbound
`order.confirmed`, `order.amended`, `order.cancelled`, `allocation.proposed` → PPC;
`escalation.created`, `escalation.message` → receiving department. Each also creates a `department_notifications` row.

## Simulators
`src/integrations/simulators.ts` generates realistic events from current state (capacity drift, stock changes, PO
progress and delays, production progress, inspections with a 20 % fail rate, packing/dispatch, payments and credit
updates, new CRM enquiries). They call the same `ingest_event` function a real connector would call.

## Replacing a simulator with a real connector
Implement a server-side job (e.g. a Supabase Edge Function or the source module's webhook) that maps the source
payload to the contract above and calls `ingest_event`. Set `integration_sources.is_simulated = false` and the real
endpoint. No ORDERWISE screen or rule needs to change.
