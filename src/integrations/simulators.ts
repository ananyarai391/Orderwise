/**
 * SIMULATED departmental endpoints. They stand in for the APIs of CRM, Inventory, Procurement, PPC, Production,
 * Quality, Warehouse & Logistics and Finance. Each generator reads current ORDERWISE state and produces events in
 * the documented contract (docs/INTEGRATION.md); ingestion and application happen in SQL (ingest_event).
 * No live ERP connection exists — every event is stored with is_simulated = true.
 */
import type { Db } from '@/db/types';
import { addDays, todayIso, weekStart } from '@/domain/dates';

export interface SimEvent { event_type: string; source_reference: string; entity_type?: string; entity_ref?: string; payload: Record<string, unknown> }
type Gen = (db: Db) => Promise<SimEvent[]>;

const rnd = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
const stamp = () => new Date().toISOString().replace(/\D/g, '').slice(0, 14);

export const EVENT_CONTRACTS: Record<string, { source: string; payload: string; effect: string }> = {
  'crm.enquiry': { source: 'CRM', payload: '{ crm_ref, buyer_code, style_name, category_code, quantity, target_price_usd?, required_delivery, destination_port?, gsm?, colours:[{code, ratio_pct}], sizes:[{size_code, ratio_pct}] }', effect: 'Creates an enquiry (source = crm); duplicate crm_ref ignored' },
  'inventory.stock_level': { source: 'INV', payload: '{ material_code, factory_code?, on_hand, allocated }', effect: 'New stock snapshot for the material at a factory store or central store' },
  'procurement.po_status': { source: 'PROC', payload: '{ po_ref, material_code, quantity, eta, status, order_no?, reason? }', effect: 'Upserts PO status/ETA; received → material-ready actual; delayed → material-ready forecast' },
  'ppc.capacity_snapshot': { source: 'PPC', payload: '{ factory_code, week_start, available_minutes, committed_minutes }', effect: 'Upserts weekly capacity used by feasibility and allocation' },
  'milestone.forecast': { source: 'PPC/PROD/PROC', payload: '{ order_no, milestone_code, forecast_date, reason? }', effect: 'Sets the forecast date of an open milestone' },
  'production.output': { source: 'PROD', payload: '{ order_no, progress_pct, forecast_completion? }', effect: 'Production progress; > 0 sets production start and order status in_production; 100 completes' },
  'quality.inspection': { source: 'QA', payload: '{ order_no, result: pass|fail, defects?, reinspection_days? }', effect: 'Pass → quality clearance actual; fail → forecast + re-inspection days' },
  'warehouse.packing': { source: 'WHL', payload: '{ order_no, packed_pct }', effect: 'Packing progress; 100 completes packing' },
  'logistics.dispatch': { source: 'WHL', payload: '{ order_no, status: ready|shipped, vessel?, etd?, eta? }', effect: 'Dispatch-ready / shipment actuals; shipped → order status shipped' },
  'finance.credit_update': { source: 'FIN', payload: '{ buyer_code, credit_limit_usd, outstanding_usd, overdue_usd, avg_days_to_pay?, credit_status }', effect: 'New credit snapshot used by credit checks and approval rules' },
  'finance.payment': { source: 'FIN', payload: '{ invoice_no, buyer_code, order_no?, invoice_date, due_date, amount_usd, paid_date?, paid_amount_usd, status }', effect: 'Upserts invoice / payment reference' },
};

const generators: Record<string, Gen> = {
  PPC: async (db) => {
    const ws = weekStart(todayIso());
    const load = await db.select<any>('v_factory_week_load', { filters: [['week_start', 'gte', ws], ['week_start', 'lt', addDays(ws, 56)]] });
    const ev: SimEvent[] = load.map((w) => {
      const delta = Math.round(Number(w.available_minutes) * rnd(-0.02, 0.025));
      return { event_type: 'ppc.capacity_snapshot', source_reference: `PPC-CAP-${w.factory_code}-${w.week_start}-${stamp()}`, entity_type: 'factory', entity_ref: w.factory_code,
        payload: { factory_code: w.factory_code, week_start: w.week_start, available_minutes: Number(w.available_minutes), committed_minutes: Math.max(0, Math.min(Number(w.available_minutes), Number(w.committed_minutes) + delta)) } };
    });
    const ms = await db.select<any>('v_milestones', { filters: [['milestone_code', 'eq', 'production'], ['actual_date', 'is', null], ['status', 'neq', 'cancelled']] });
    const orders = await db.select<any>('sales_orders', { columns: 'id,order_no,status', filters: [['status', 'eq', 'in_production']] });
    const cand = ms.filter((m) => orders.some((o) => o.id === m.sales_order_id));
    if (cand.length && Math.random() < 0.5) {
      const m = pick(cand);
      const o = orders.find((x) => x.id === m.sales_order_id)!;
      ev.push({ event_type: 'milestone.forecast', source_reference: `PPC-FC-${o.order_no}-${stamp()}`, entity_type: 'sales_order', entity_ref: o.order_no,
        payload: { order_no: o.order_no, milestone_code: 'production', forecast_date: addDays(m.forecast_date ?? m.planned_date, Math.round(rnd(1, 4))), reason: pick(['Line rebalancing after absenteeism', 'Machine breakdown on 2 lines', 'Priority order inserted by PPC']) } });
    }
    return ev;
  },
  INV: async (db) => {
    const stock = await db.select<any>('v_material_stock_by_location');
    return Array.from({ length: Math.min(8, stock.length) }, () => pick(stock)).map((s) => ({
      event_type: 'inventory.stock_level', source_reference: `INV-STK-${s.material_code}-${s.factory_code ?? 'CEN'}-${stamp()}`, entity_type: 'material', entity_ref: s.material_code,
      payload: { material_code: s.material_code, factory_code: s.factory_code, on_hand: Math.max(0, Math.round(Number(s.on_hand) * rnd(0.85, 1.2))), allocated: Math.round(Number(s.allocated) * rnd(0.9, 1.1)) },
    }));
  },
  PROC: async (db) => {
    const pos = await db.select<any>('procurement_status', { filters: [['status', 'in', ['planned', 'ordered', 'in_transit', 'delayed']]] });
    const mats = await db.select<any>('materials', { columns: 'id,code' });
    const orders = await db.select<any>('sales_orders', { columns: 'id,order_no' });
    const today = todayIso();
    return pos.slice(0, 10).map((p) => {
      let status = p.status, eta = p.eta;
      if (p.status === 'planned') status = 'ordered';
      else if (p.status === 'ordered') status = Math.random() < 0.15 ? 'delayed' : 'in_transit';
      else if (p.status === 'in_transit' && p.eta <= addDays(today, 3)) status = 'received';
      else if (p.status === 'delayed') { status = Math.random() < 0.5 ? 'in_transit' : 'delayed'; }
      if (status === 'delayed') eta = addDays(p.eta, Math.round(rnd(2, 6)));
      return { event_type: 'procurement.po_status', source_reference: `PROC-${p.po_ref}-${stamp()}`, entity_type: 'po', entity_ref: p.po_ref,
        payload: { po_ref: p.po_ref, material_code: mats.find((m) => m.id === p.material_id)?.code, quantity: Number(p.quantity), eta, status, order_no: orders.find((o) => o.id === p.sales_order_id)?.order_no, reason: status === 'delayed' ? 'Mill capacity constraint' : undefined } };
    });
  },
  PROD: async (db) => {
    const ms = await db.select<any>('v_milestones', { filters: [['milestone_code', 'in', ['production', 'production_start', 'material_ready']]] });
    const orders = await db.select<any>('sales_orders', { columns: 'id,order_no,status', filters: [['status', 'in', ['confirmed', 'in_production']]] });
    const today = todayIso();
    const ev: SimEvent[] = [];
    for (const o of orders) {
      const prod = ms.find((m) => m.sales_order_id === o.id && m.milestone_code === 'production');
      const start = ms.find((m) => m.sales_order_id === o.id && m.milestone_code === 'production_start');
      const mat = ms.find((m) => m.sales_order_id === o.id && m.milestone_code === 'material_ready');
      if (!prod || prod.actual_date) continue;
      if (o.status === 'confirmed' && !(start?.planned_date <= today && mat?.actual_date)) continue;
      const next = Math.min(100, Math.round(Number(prod.progress_pct) + rnd(6, 18)));
      ev.push({ event_type: 'production.output', source_reference: `PROD-WIP-${o.order_no}-${stamp()}`, entity_type: 'sales_order', entity_ref: o.order_no, payload: { order_no: o.order_no, progress_pct: Math.max(next, 5) } });
    }
    return ev;
  },
  QA: async (db) => {
    const ms = await db.select<any>('v_milestones', { filters: [['milestone_code', 'in', ['production', 'quality_clearance']]] });
    const orders = await db.select<any>('sales_orders', { columns: 'id,order_no', filters: [['status', 'in', ['in_production', 'confirmed']]] });
    return orders.filter((o) => ms.some((m) => m.sales_order_id === o.id && m.milestone_code === 'production' && m.actual_date) && ms.some((m) => m.sales_order_id === o.id && m.milestone_code === 'quality_clearance' && !m.actual_date))
      .map((o) => {
        const pass = Math.random() < 0.8;
        return { event_type: 'quality.inspection', source_reference: `QA-FRI-${o.order_no}-${stamp()}`, entity_type: 'sales_order', entity_ref: o.order_no, payload: { order_no: o.order_no, result: pass ? 'pass' : 'fail', defects: pass ? undefined : pick(['Measurement out of tolerance on chest', 'Shade band variation', 'Broken stitches above AQL']), reinspection_days: 3 } };
      });
  },
  WHL: async (db) => {
    const ms = await db.select<any>('v_milestones', { filters: [['milestone_code', 'in', ['quality_clearance', 'packing', 'dispatch_ready', 'shipment']]] });
    const orders = await db.select<any>('sales_orders', { columns: 'id,order_no,ex_factory_date', filters: [['status', 'in', ['in_production', 'confirmed']]] });
    const today = todayIso();
    const ev: SimEvent[] = [];
    const m = (id: string, c: string) => ms.find((x) => x.sales_order_id === id && x.milestone_code === c);
    for (const o of orders) {
      if (!m(o.id, 'quality_clearance')?.actual_date) continue;
      const pk = m(o.id, 'packing');
      if (pk && !pk.actual_date) ev.push({ event_type: 'warehouse.packing', source_reference: `WHL-PCK-${o.order_no}-${stamp()}`, entity_type: 'sales_order', entity_ref: o.order_no, payload: { order_no: o.order_no, packed_pct: Math.min(100, Number(pk.progress_pct) + 50) } });
      else if (!m(o.id, 'dispatch_ready')?.actual_date) ev.push({ event_type: 'logistics.dispatch', source_reference: `WHL-DSP-${o.order_no}-${stamp()}`, entity_type: 'sales_order', entity_ref: o.order_no, payload: { order_no: o.order_no, status: 'ready' } });
      else if (o.ex_factory_date <= addDays(today, 2)) ev.push({ event_type: 'logistics.dispatch', source_reference: `WHL-SHP-${o.order_no}-${stamp()}`, entity_type: 'sales_order', entity_ref: o.order_no, payload: { order_no: o.order_no, status: 'shipped', vessel: pick(['MSC Aurora', 'Maersk Kolkata', 'CMA CGM Tage', 'ONE Harmony']), etd: today } });
    }
    return ev;
  },
  FIN: async (db) => {
    const buyers = await db.select<any>('v_buyer_summary', { columns: 'id,code,credit_limit_usd,fin_credit_limit_usd,credit_status' });
    const pays = await db.select<any>('payment_references', { filters: [['status', 'in', ['open', 'overdue']]] });
    const today = todayIso();
    const ev: SimEvent[] = [];
    for (const p of pays.filter((x) => x.due_date <= addDays(today, 5)).slice(0, 4)) {
      if (Math.random() < 0.5) ev.push({ event_type: 'finance.payment', source_reference: `FIN-PAY-${p.invoice_no}-${stamp()}`, entity_type: 'invoice', entity_ref: p.invoice_no,
        payload: { invoice_no: p.invoice_no, buyer_code: buyers.find((b) => b.id === p.buyer_id)?.code, invoice_date: p.invoice_date, due_date: p.due_date, amount_usd: Number(p.amount_usd), paid_date: today, paid_amount_usd: Number(p.amount_usd), status: 'paid' } });
    }
    const refreshed = await db.select<any>('payment_references', { filters: [['status', 'in', ['open', 'overdue']]] });
    for (const b of buyers) {
      const paidNow = new Set(ev.map((e) => e.payload.invoice_no));
      const open = refreshed.filter((p) => p.buyer_id === b.id && !paidNow.has(p.invoice_no));
      const outstanding = open.reduce((a, p) => a + Number(p.amount_usd) - Number(p.paid_amount_usd), 0);
      const overdue = open.filter((p) => p.due_date < today).reduce((a, p) => a + Number(p.amount_usd) - Number(p.paid_amount_usd), 0);
      ev.push({ event_type: 'finance.credit_update', source_reference: `FIN-CR-${b.code}-${stamp()}`, entity_type: 'buyer', entity_ref: b.code,
        payload: { buyer_code: b.code, credit_limit_usd: Number(b.fin_credit_limit_usd ?? b.credit_limit_usd), outstanding_usd: Math.round(outstanding), overdue_usd: Math.round(overdue), credit_status: b.credit_status } });
    }
    return ev;
  },
  CRM: async (db) => {
    const buyers = await db.select<any>('buyers', { columns: 'code,market', filters: [['status', 'eq', 'active']] });
    const b = pick(buyers);
    const cat = pick(['TEE', 'POLO', 'SHIRT', 'HOODIE', 'BLOUSE', 'TROUSER']);
    const ref = `CRM-ENQ-${stamp()}`;
    return [{ event_type: 'crm.enquiry', source_reference: ref, entity_type: 'enquiry', entity_ref: ref, payload: {
      crm_ref: ref, buyer_code: b.code, style_name: pick(['Core Range Refresh', 'Capsule Drop', 'Replenishment Basic', 'Holiday Edit']), category_code: cat,
      quantity: Math.round(rnd(30, 200)) * 100, required_delivery: addDays(todayIso(), Math.round(rnd(100, 160))), destination_port: '', gsm: cat === 'TEE' ? 180 : cat === 'POLO' ? 220 : cat === 'HOODIE' ? 300 : null,
      colours: [{ code: 'BLK', ratio_pct: 50 }, { code: 'NVY', ratio_pct: 50 }], sizes: [{ size_code: 'S', ratio_pct: 20 }, { size_code: 'M', ratio_pct: 30 }, { size_code: 'L', ratio_pct: 30 }, { size_code: 'XL', ratio_pct: 20 }],
    } }];
  },
};

export async function runSimulatedSync(db: Db, source: string): Promise<{ status: string; events: number; failed: number }> {
  const gen = generators[source];
  if (!gen) throw new Error(`No simulator for ${source}`);
  const run = await db.rpc<any>('start_sync_run', { source_code: source });
  const events = await gen(db);
  for (const e of events) await db.rpc('ingest_event', { source_code: source, sync_run_id: run.id, occurred_at: new Date().toISOString(), ...e });
  const fin = await db.rpc<any>('finish_sync_run', { id: run.id });
  return { status: fin.status, events: fin.events, failed: fin.failed };
}

export async function sendMalformedEvent(db: Db) {
  return db.rpc<any>('ingest_event', { source_code: 'PROD', event_type: 'production.output', source_reference: `PROD-TEST-${stamp()}`, payload: { order_no: 'SO-0000-0000', progress_pct: 50 } });
}
