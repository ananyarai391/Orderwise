/**
 * End-to-end workflow against the real schema, functions, views and seed (PGlite, in-memory).
 * Enquiry → costing → quotation (+revision, approval) → order → feasibility → allocation (+override)
 * → amendment via simulator → integration events → risk → escalation (two-way) → cancellation; audit & consistency.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { PgliteDb } from '@/db/pglite';
import { openTestDb } from './helpers';
import { loadDecisionContext, loadOrderInput } from '@/api/decision';
import { suggestComponents, computeCosting, type CategoryCostBasis } from '@/domain/costing';
import { assessFeasibility } from '@/domain/feasibility';
import { scoreFactories, DEFAULT_WEIGHTS } from '@/domain/allocation';
import { simulate } from '@/domain/impact';
import { detectRisks } from '@/domain/risk';
import { addDays, todayIso } from '@/domain/dates';

let db: PgliteDb;
let users: Record<string, string> = {};
const as = async (key: string) => db.setUser(users[key]);
const one = async <T = any,>(sql: string, p: unknown[] = []) => (await db.raw<T>(sql, p))[0];

beforeAll(async () => {
  ({ db, users } = await openTestDb());
});

const state: Record<string, any> = {};

describe('enquiry → quotation → order', () => {
  it('validates enquiry ratios and dates', async () => {
    await as('priya');
    const buyer = await one<{ id: string }>(`select id from buyers where code = 'NHV'`);
    const cols = await db.raw<{ id: string }>(`select id from colours where code in ('BLK','NVY') order by code`);
    const base = { buyer_id: buyer.id, style_name: 'Test Crew Tee', category_code: 'TEE', quantity: 12000, required_delivery: addDays(todayIso(), 150), gsm: 180,
      colours: [{ colour_id: cols[0].id, ratio_pct: 60 }, { colour_id: cols[1].id, ratio_pct: 40 }], sizes: [{ size_code: 'S', ratio_pct: 20 }, { size_code: 'M', ratio_pct: 40 }, { size_code: 'L', ratio_pct: 40 }] };
    await expect(db.rpc('save_enquiry', { ...base, sizes: [{ size_code: 'S', ratio_pct: 20 }] })).rejects.toThrow(/must total 100/);
    await expect(db.rpc('save_enquiry', { ...base, required_delivery: '2020-01-01' })).rejects.toThrow(/past/);
    await expect(db.rpc('save_enquiry', { ...base, quantity: 0 })).rejects.toThrow(/greater than zero/);
    const r = await db.rpc<any>('save_enquiry', base);
    expect(r.enquiry_no).toMatch(/^ENQ-\d{4}-\d{4}$/);
    state.enquiryId = r.id;
    state.buyerId = buyer.id;
  });

  it('roles without the permission cannot write (Finance cannot register enquiries)', async () => {
    await as('meera');
    await expect(db.rpc('save_enquiry', { buyer_id: state.buyerId })).rejects.toThrow(/Not permitted/);
  });

  it('saves a costing sheet whose totals match the TypeScript engine', async () => {
    await as('priya');
    const cat = await one<CategoryCostBasis>(`select * from garment_categories where code = 'TEE'`);
    const comps = suggestComponents({ category: { ...cat, sam_avg: Number(cat.sam_avg), fabric_rate_inr: Number(cat.fabric_rate_inr), wastage_pct: Number(cat.wastage_pct), trims_cost_inr: Number(cat.trims_cost_inr), wash_print_inr: Number(cat.wash_print_inr) } as CategoryCostBasis, gsm: 180, efficiency: 0.75, costPerMinuteInr: 5.3 });
    const ts = computeCosting({ components: comps, overheadPct: 12, financePct: 1.5, commissionPct: 2, targetMarginPct: 15, fxRate: 88 });
    const r = await db.rpc<any>('save_costing_sheet', { enquiry_id: state.enquiryId, category_code: 'TEE', quantity: 12000, sam: 8, efficiency: 0.75, cost_per_minute_inr: 5.3, fx_rate: 88, overhead_pct: 12, finance_pct: 1.5, commission_pct: 2, target_margin_pct: 15, components: comps });
    expect(Number(r.total_cost_inr)).toBeCloseTo(ts.totalInr, 1);
    expect(Number(r.suggested_fob_usd)).toBeCloseTo(ts.suggestedFobUsd, 2);
    state.costingId = r.id;
    state.costUsd = Number(r.total_cost_usd);
    expect((await one<any>('select status from enquiries where id = $1', [state.enquiryId])).status).toBe('costing');
  });

  it('low-margin quotation needs Sales Manager approval; self-approval is blocked', async () => {
    const lowFob = Math.round((state.costUsd / (1 - 0.12)) * 100) / 100; // ~10% margin after 2% commission
    const q = await db.rpc<any>('create_quotation', { costing_sheet_id: state.costingId, fob_usd: lowFob });
    expect(q.status).toBe('pending_approval');
    expect(Number(q.margin_pct)).toBeLessThan(12);
    const appr = await one<any>(`select * from approvals where entity_id = $1 and status = 'pending'`, [q.id]);
    expect(appr.rule_code).toBe('Q_MARGIN_LOW');
    await expect(db.rpc('decide_approval', { approval_id: appr.id, decision: 'approved' })).rejects.toThrow(/Requires sales_manager/);
    await as('kavita');
    await expect(db.rpc('decide_approval', { approval_id: appr.id, decision: 'rejected' })).rejects.toThrow(/comment is required/);
    await db.rpc('decide_approval', { approval_id: appr.id, decision: 'approved', comment: 'Strategic' });
    expect((await one<any>('select status from quotations where id = $1', [q.id])).status).toBe('approved');
    state.q0 = q.id;
  });

  it('a revision supersedes the previous quote and keeps the quote number', async () => {
    await as('priya');
    await db.rpc('add_negotiation_event', { quotation_id: state.q0, party: 'buyer', event_type: 'counter_offer', price_usd: 3.1, note: 'Buyer target' });
    const fob = Math.ceil((state.costUsd / (1 - 0.17)) * 100) / 100;
    const q1 = await db.rpc<any>('create_quotation', { costing_sheet_id: state.costingId, fob_usd: fob });
    expect(q1.revision_no).toBe(1);
    expect(q1.status).toBe('approved');
    const prev = await one<any>('select status, quote_no from quotations where id = $1', [state.q0]);
    expect(prev.status).toBe('superseded');
    expect(prev.quote_no).toBe(q1.quote_no);
    await expect(db.rpc('set_quotation_status', { id: state.q0, status: 'sent' })).rejects.toThrow(/approved/);
    await db.rpc('set_quotation_status', { id: q1.id, status: 'sent' });
    await db.rpc('set_quotation_status', { id: q1.id, status: 'accepted', note: 'PO to follow' });
    state.q1 = q1.id;
    state.fob = fob;
  });

  it('converts the accepted quotation into a sales order with a colour × size matrix', async () => {
    const exf = addDays(todayIso(), 110);
    const r = await db.rpc<any>('convert_quotation_to_order', { quotation_id: state.q1, buyer_po_no: 'NHV-PO-TEST1', ex_factory_date: exf, delivery_date: addDays(exf, 28) });
    expect(r.status).toBe('pending_approval');
    state.orderId = r.id;
    const so = await one<any>('select * from v_order_summary where id = $1', [r.id]);
    expect(so.total_qty).toBe(12000);
    const sum = await one<any>('select sum(quantity)::int q, count(*)::int n from sales_order_variants where sales_order_id = $1', [r.id]);
    expect(sum.q).toBe(12000);
    expect(sum.n).toBe(6); // 2 colours × 3 sizes
    expect(Number(so.est_margin_pct)).toBeCloseTo(15, 0); // quote margin carried into order cost (commission included)
    expect((await one<any>('select status from enquiries where id = $1', [state.enquiryId])).status).toBe('won');
    await expect(db.rpc('convert_quotation_to_order', { quotation_id: state.q1, buyer_po_no: 'X', ex_factory_date: exf, delivery_date: exf })).rejects.toThrow(/already converted/);
  });
});

describe('decision support', () => {
  it('feasibility assessment runs on real data and is stored with its rule trace', async () => {
    const { order } = await loadOrderInput(db, state.orderId);
    const ctx = await loadDecisionContext(db, { buyerId: state.buyerId, excludeOrderId: state.orderId });
    const f = assessFeasibility(order, ctx);
    expect(f.checks.map((c) => c.key)).toEqual(['material', 'capacity', 'efficiency', 'lead_time', 'profitability', 'commitments', 'credit']);
    expect(f.onTimeProbability).toBeGreaterThan(0);
    const saved = await db.rpc<any>('save_feasibility_assessment', {
      sales_order_id: state.orderId, factory_id: f.assessedFactoryId, inputs: { ex_factory: order.ex_factory_date }, checks: f.checks, overall_status: f.overall,
      recommendation: f.primary.recommendation, recommendation_detail: f.primary, alternatives: f.alternatives, on_time_probability: f.onTimeProbability, earliest_feasible_date: f.earliestFeasibleDate,
    });
    const matching = ({ accept: 'accepted', accept_with_conditions: 'accepted_with_conditions', reject: 'rejected' } as Record<string, string>)[f.primary.recommendation] ?? 'renegotiate';
    await expect(db.rpc('record_feasibility_decision', { id: saved.id, decision: matching })).rejects.toThrow(/note/);
    await db.rpc('record_feasibility_decision', { id: saved.id, decision: matching, note: 'Capacity confirmed with PPC' });
    state.feasId = saved.id;
  });

  it('order approval confirms the order, plans milestones and notifies PPC', async () => {
    await as('kavita');
    const pend = await db.raw<any>(`select * from approvals where entity_type = 'sales_order' and entity_id = $1 and status = 'pending'`, [state.orderId]);
    expect(pend.map((a) => a.rule_code)).toContain('SO_ACCEPT');
    for (const a of pend) {
      if (a.required_role === 'head_of_sales') await as('rohan');
      else await as('kavita');
      await db.rpc('decide_approval', { approval_id: a.id, decision: 'approved', comment: 'ok' });
    }
    const so = await one<any>('select status from sales_orders where id = $1', [state.orderId]);
    expect(so.status).toBe('confirmed');
    const ms = await db.raw<any>('select * from v_milestones where sales_order_id = $1 order by seq', [state.orderId]);
    expect(ms).toHaveLength(8);
    expect(ms[0].actual_date).not.toBeNull();
    for (let i = 1; i < ms.length; i++) expect(ms[i].planned_date >= ms[i - 1].planned_date || ms[i].milestone_code === 'material_ready').toBe(true);
    const ev = await one<any>(`select * from integration_events where event_type = 'order.confirmed' and entity_ref = $1`, [state.orderId]);
    expect(ev.direction).toBe('outbound');
  });

  it('allocation: recommended proposal goes to PPC; override needs a reason and approval', async () => {
    await as('priya');
    const { order } = await loadOrderInput(db, state.orderId);
    const ctx = await loadDecisionContext(db, { buyerId: state.buyerId, excludeOrderId: state.orderId });
    const res = scoreFactories(order, ctx, DEFAULT_WEIGHTS);
    expect(res.recommendation.lines.length).toBeGreaterThan(0);
    const rec = res.recommendation.lines.map((l) => ({ factory_id: l.factory_id, quantity: l.quantity }));
    const sel = res.recommendation.lines.map((l) => ({ factory_id: l.factory_id, quantity: l.quantity, sah: l.minutes / 60, est_cost_usd: l.cost_usd }));
    await expect(db.rpc('save_allocation', { sales_order_id: state.orderId, weights: DEFAULT_WEIGHTS, result: {}, recommended: rec, selected: [{ ...sel[0], quantity: 5 }] })).rejects.toThrow(/must equal/);
    const r = await db.rpc<any>('save_allocation', { sales_order_id: state.orderId, weights: DEFAULT_WEIGHTS, result: {}, recommended: rec, selected: sel });
    expect(r.status).toBe('sent_to_ppc');
    const other = res.factories.find((f) => f.eligible && f.evaluation.factory_id !== rec[0].factory_id)!;
    const override = [{ factory_id: other.evaluation.factory_id, quantity: 12000, sah: other.evaluation.sah, est_cost_usd: other.evaluation.productionCostUsd }];
    await expect(db.rpc('save_allocation', { sales_order_id: state.orderId, weights: DEFAULT_WEIGHTS, result: {}, recommended: rec, selected: override })).rejects.toThrow(/Override reason/);
    const o = await db.rpc<any>('save_allocation', { sales_order_id: state.orderId, weights: DEFAULT_WEIGHTS, result: {}, recommended: rec, selected: override, override_reason: 'Buyer-nominated factory audit' });
    expect(o.status).toBe('pending_approval');
    await as('kavita');
    const a = await one<any>(`select id from approvals where entity_type = 'allocation' and entity_id = $1`, [o.run_id]);
    await db.rpc('decide_approval', { approval_id: a.id, decision: 'approved', comment: 'Agreed' });
    const so = await one<any>('select primary_factory_id from sales_orders where id = $1', [state.orderId]);
    expect(so.primary_factory_id).toBe(other.evaluation.factory_id);
    const live = await db.raw<any>(`select status from order_allocations where sales_order_id = $1 and status <> 'superseded'`, [state.orderId]);
    expect(live.every((x) => x.status === 'sent_to_ppc')).toBe(true);
  });

  it('simulated change becomes an approved amendment that updates matrix, version and dependent views', async () => {
    await as('priya');
    const { order } = await loadOrderInput(db, state.orderId);
    const ctx = await loadDecisionContext(db, { buyerId: state.buyerId, excludeOrderId: state.orderId });
    const fid = (await one<any>('select primary_factory_id from sales_orders where id = $1', [state.orderId])).primary_factory_id;
    const sim = simulate(order, { totalQuantity: 14400 }, ctx, fid);
    expect(sim.after.totalQty).toBe(14400);
    expect(sim.after.sah).toBeGreaterThan(sim.before.sah);
    const am = await db.rpc<any>('request_amendment', { sales_order_id: state.orderId, amendment_type: sim.amendmentType, reason: 'Buyer +20%', changes: sim.changes, impact: { before: sim.before, after: sim.after } });
    await expect(db.rpc('request_amendment', { sales_order_id: state.orderId, amendment_type: 'delivery', reason: 'x', changes: {} })).rejects.toThrow(/already has an amendment/);
    await as('kavita');
    const a = await one<any>(`select id from approvals where entity_type = 'amendment' and entity_id = $1`, [am.id]);
    const res = await db.rpc<any>('decide_approval', { approval_id: a.id, decision: 'approved', comment: 'ok' });
    expect(res.applied_version).toBe(2);
    const so = await one<any>('select * from v_order_summary where id = $1', [state.orderId]);
    expect(so.total_qty).toBe(14400);
    expect(so.version).toBe(2);
    expect(Number(so.total_value_usd)).toBeCloseTo(14400 * state.fob, 0);
    expect((await one<any>('select is_stale from feasibility_assessments where id = $1', [state.feasId])).is_stale).toBe(true);
    const buyerView = await one<any>('select order_value_usd from v_buyer_summary where id = $1', [state.buyerId]);
    const direct = await one<any>(`select sum(total_value_usd) v from sales_orders where buyer_id = $1 and status not in ('cancelled','draft')`, [state.buyerId]);
    expect(Number(buyerView.order_value_usd)).toBeCloseTo(Number(direct.v), 2);
  });
});

describe('monitoring & integration', () => {
  it('inbound events update milestones, order status and projected slip; bad events fail safely', async () => {
    await as('vikram');
    const so = await one<any>('select order_no from sales_orders where id = $1', [state.orderId]);
    const run = await db.rpc<any>('start_sync_run', { source_code: 'PROD' });
    const ok = await db.rpc<any>('ingest_event', { source_code: 'PROD', event_type: 'production.output', source_reference: 'T-1', sync_run_id: run.id, payload: { order_no: so.order_no, progress_pct: 40 } });
    expect(ok.sync_status).toBe('applied');
    const bad = await db.rpc<any>('ingest_event', { source_code: 'PROD', event_type: 'production.output', source_reference: 'T-2', sync_run_id: run.id, payload: { order_no: 'NOPE', progress_pct: 10 } });
    expect(bad.sync_status).toBe('failed');
    const fin = await db.rpc<any>('finish_sync_run', { id: run.id });
    expect(fin.status).toBe('partial');
    expect((await one<any>('select status from sales_orders where id = $1', [state.orderId])).status).toBe('in_production');
    const prodMs = await one<any>(`select planned_date from order_milestones where sales_order_id = $1 and milestone_code = 'production'`, [state.orderId]);
    await db.rpc('ingest_event', { source_code: 'PPC', event_type: 'milestone.forecast', source_reference: 'T-3', payload: { order_no: so.order_no, milestone_code: 'production', forecast_date: addDays(prodMs.planned_date, 6), reason: 'Line short' } });
    const v = await one<any>('select projected_slip_days, risk_level from v_order_summary where id = $1', [state.orderId]);
    expect(v.projected_slip_days).toBe(6);
    expect(v.risk_level).toBe('high');
  });

  it('risk rules raise a risk which is escalated and tracked through a two-way thread', async () => {
    await as('priya');
    const o = await one<any>(`select v.*, b.late_penalty_pct_per_week, bs.credit_status, true as has_allocation from v_order_summary v join buyers b on b.id = v.buyer_id join v_buyer_summary bs on bs.id = v.buyer_id where v.id = $1`, [state.orderId]);
    const ms = await db.raw<any>('select * from v_milestones where sales_order_id = $1', [state.orderId]);
    const found = detectRisks([o], ms, todayIso());
    const slip = found.find((r) => r.rule_code === 'MS_SLIP')!;
    expect(slip.severity).toBe('high');
    const r1 = await db.rpc<any>('raise_risk', { ...slip, detected_by: 'rule' });
    const r2 = await db.rpc<any>('raise_risk', { ...slip, detected_by: 'rule' });
    expect(r2.id).toBe(r1.id); // de-duplicated by rule code
    await expect(db.rpc('raise_escalation', { sales_order_id: state.orderId, risk_id: r1.id, to_department: 'PPC', severity: 'high', reason: 'Slip', expected_resolution_date: addDays(todayIso(), 3) })).rejects.toThrow(/owner/);
    const e = await db.rpc<any>('raise_escalation', { sales_order_id: state.orderId, risk_id: r1.id, to_department: 'PPC', owner_name: 'Anita Joshi', severity: 'high', reason: 'Projected 6-day slip', requested_action: 'Add overtime', expected_resolution_date: addDays(todayIso(), 3) });
    expect((await one<any>('select status from escalations where id = $1', [e.id])).status).toBe('sent');
    await expect(db.rpc('escalation_update', { id: e.id, status: 'acknowledged', body: 'x' })).rejects.toThrow(/receiving department/);
    await as('anita');
    await db.rpc('escalation_update', { id: e.id, status: 'acknowledged', body: 'Looking into it' });
    await expect(db.rpc('escalation_update', { id: e.id, status: 'sent', body: 'x' })).rejects.toThrow(/Cannot move/);
    await as('priya');
    await db.rpc('escalation_update', { id: e.id, body: 'Please confirm overtime plan by tomorrow' });
    await as('anita');
    await db.rpc('escalation_update', { id: e.id, status: 'in_progress', body: 'Saturday OT approved', expected_resolution_date: addDays(todayIso(), 2) });
    await expect(db.rpc('escalation_update', { id: e.id, status: 'resolved' })).rejects.toThrow(/resolution note/);
    await db.rpc('escalation_update', { id: e.id, status: 'resolved', body: 'Recovered 4 days; 2-day residual' });
    expect((await one<any>('select expected_resolution_date from escalations where id = $1', [e.id])).expected_resolution_date).toBe(addDays(todayIso(), 2));
    const thread = await db.raw<any>('select direction from escalation_messages where escalation_id = $1 order by created_at', [e.id]);
    expect(thread.map((t) => t.direction)).toEqual(['sales_to_dept', 'system', 'dept_to_sales', 'sales_to_dept', 'dept_to_sales', 'dept_to_sales']);
    const s = await one<any>('select * from v_escalation_summary where id = $1', [e.id]);
    expect(s.status).toBe('resolved');
    expect(s.acknowledged_at).not.toBeNull();
    const inbound = await one<any>(`select count(*)::int n from integration_events where entity_ref = $1 and direction = 'inbound'`, [e.id]);
    expect(inbound.n).toBe(3);
  });

  it('cancellation needs Head of Sales and releases PPC capacity', async () => {
    await as('priya');
    const am = await db.rpc<any>('request_amendment', { sales_order_id: state.orderId, amendment_type: 'cancellation', reason: 'Buyer withdrew programme', changes: {} });
    const a = await one<any>(`select id from approvals where entity_id = $1`, [am.id]);
    await as('kavita');
    await expect(db.rpc('decide_approval', { approval_id: a.id, decision: 'approved' })).rejects.toThrow(/head_of_sales/);
    await as('rohan');
    await db.rpc('decide_approval', { approval_id: a.id, decision: 'approved', comment: 'Liability agreed' });
    const so = await one<any>('select status, version from sales_orders where id = $1', [state.orderId]);
    expect(so.status).toBe('cancelled');
    expect(so.version).toBe(3);
    expect((await one<any>('select count(*)::int n from factory_commitments where sales_order_id = $1', [state.orderId])).n).toBe(0);
    expect((await one<any>(`select count(*)::int n from risks where sales_order_id = $1 and status <> 'closed'`, [state.orderId])).n).toBe(0);
  });

  it('every important action is in the audit log with the acting user', async () => {
    const rows = await db.raw<any>(`select table_name, action, actor_name, context from audit_logs where row_id = $1 or new_data ->> 'sales_order_id' = $1 order by id`, [state.orderId]);
    const ctxs = rows.map((r) => String(r.context ?? ''));
    for (const c of ['convert_quotation_to_order', 'decide_approval', 'save_allocation', 'apply_amendment', 'request_amendment']) expect(ctxs.some((x) => x.includes(c)), c).toBe(true);
    expect(rows.every((r) => r.actor_name)).toBe(true);
  });
});

describe('seed consistency', () => {
  it('order totals equal the sum of variant rows for every order', async () => {
    const bad = await db.raw<any>(`select so.order_no from sales_orders so left join (select sales_order_id, sum(quantity) q, sum(quantity * unit_price_usd) v from sales_order_variants group by 1) x on x.sales_order_id = so.id where so.total_qty <> coalesce(x.q, 0) or abs(so.total_value_usd - coalesce(x.v, 0)) > 0.01`);
    expect(bad).toEqual([]);
  });
  it('PPC committed minutes equal the sum of commitments', async () => {
    const bad = await db.raw<any>(`select c.factory_id, c.week_start from factory_capacity_snapshots c where c.committed_minutes <> (select coalesce(sum(minutes), 0) from factory_commitments x where x.factory_id = c.factory_id and x.week_start = c.week_start)`);
    expect(bad).toEqual([]);
  });
  it('every confirmed+ order has 8 milestones and an allocation', async () => {
    const bad = await db.raw<any>(`select order_no from sales_orders so where status in ('confirmed','in_production','shipped','closed') and ((select count(*) from order_milestones m where m.sales_order_id = so.id) <> 8 or primary_factory_id is null)`);
    expect(bad).toEqual([]);
  });
  it('enquiry and quotation ratios are valid', async () => {
    const bad = await db.raw<any>(`select enquiry_id from enquiry_colours group by 1 having abs(sum(ratio_pct) - 100) > 0.01 union all select enquiry_id from enquiry_size_ratios group by 1 having abs(sum(ratio_pct) - 100) > 0.01`);
    expect(bad).toEqual([]);
  });
});

describe('in-production orders use their progress', () => {
  it('loadOrderInput carries material and sewing progress from milestones', async () => {
    const o = await one<any>(`select so.id from sales_orders so join order_milestones m on m.sales_order_id = so.id
      where so.status = 'in_production' and m.milestone_code = 'production' and m.actual_date is null and m.progress_pct > 20 order by so.order_no limit 1`);
    const { order, header } = await loadOrderInput(db, o.id);
    expect(order.progress?.productionStarted).toBe(true);
    expect(order.progress!.materialInHouseQty).toBe(Number(header.total_qty));
    expect(order.progress!.producedQty).toBeGreaterThan(0);
    const ctx = await loadDecisionContext(db, { buyerId: order.buyer_id, excludeOrderId: o.id });
    const f = assessFeasibility(order, ctx, header.primary_factory_id);
    expect(f.evaluation.material.allInHouse).toBe(true);
    expect(f.evaluation.remainingQty).toBeLessThan(Number(header.total_qty));
    expect(f.checks.find((c) => c.key === 'material')!.status).toBe('pass');
  });
});
