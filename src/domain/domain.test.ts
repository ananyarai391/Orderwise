import { describe, expect, it } from 'vitest';
import { knitAreaCm2, knitKgPerPiece, splitByRatios, fabricByColour, ratioTotal } from './consumption';
import { computeCosting, quoteMarginPct, fobForMargin, componentAmount } from './costing';
import { schedule, displacedCommitments, requiredMinutes, changeoverMinutes } from './capacity';
import { ecdfAt, onTimeProbability, productionOnTimeProbability } from './probability';
import { DEFAULT_PARAMS } from './params';
import { addDays, weekStart, diffDays } from './dates';
import { evaluateFactory, orderMetrics, type DecisionContext, type FactoryInput, type OrderInput } from './evaluate';
import { assessFeasibility } from './feasibility';
import { scoreFactories } from './allocation';
import { simulate } from './impact';
import { detectRisks, explainRiskLevel, penaltyExposure, severityFromSlip, type ExplainMilestone } from './risk';

const TODAY = '2026-12-01'; // a Tuesday

function weeks(from: string, n: number, available: number, committed: number) {
  return Array.from({ length: n }, (_, i) => ({ week_start: addDays(weekStart(from), 7 * i), available_minutes: available, committed_minutes: committed }));
}

function factory(id: string, over: Partial<FactoryInput> = {}): FactoryInput {
  return {
    id, code: id.toUpperCase(), name: `Factory ${id}`, location: 'X', cluster: 'X', operators: 100, shift_minutes: 480, working_days_per_week: 6,
    efficiency_baseline: 0.7, cost_per_minute_inr: 6, finishing_days: 7,
    capabilities: [{ category_code: 'TEE', efficiency: 0.7, is_specialised: true }],
    weeks: weeks(TODAY, 30, 200_000, 100_000), commitments: [], knownStyleIds: ['s1'], ...over,
  };
}

function ctx(over: Partial<DecisionContext> = {}): DecisionContext {
  return {
    today: TODAY, params: DEFAULT_PARAMS, fxRate: 88, overheadPct: 12, financePct: 1.5,
    factories: [factory('a')],
    materials: [{ id: 'm1', code: 'FAB-TEE-BLK', name: 'Jersey black', category_code: 'TEE', colour_id: 'blk', uom: 'kg', lead_days: 30, central_free: 100_000, factory_free: {}, incoming: [] }],
    credit: { credit_limit_usd: 1_000_000, exposure_excl_order_usd: 100_000, overdue_usd: 0, credit_status: 'ok' },
    gradingFactor: () => 1, colourUplift: () => 0, colourName: (c) => c, defaultMaterialLeadDays: 35, ...over,
  };
}

function order(qty: number, exf: string, over: Partial<OrderInput> = {}): OrderInput {
  return {
    id: 'o1', order_no: 'SO-1', buyer_id: 'b1', order_date: TODAY, ex_factory_date: exf, delivery_date: addDays(exf, 30),
    lines: [{
      style_id: 's1', style_code: 'ST1', category_code: 'TEE', sam: 8, fabric_per_pc: 0.2, fabric_uom: 'kg', fabric_rate_inr: 400,
      trims_cost_inr: 12, wash_print_inr: 0, cm_cost_inr: 60, cost_per_pc_inr: 200, unit_price_usd: 3,
      variants: [{ colourId: 'blk', sizeCode: 'M', quantity: qty }],
    }],
    ...over,
  };
}

describe('consumption', () => {
  it('computes knit panel area and kg per piece', () => {
    const g = { bodyLengthCm: 72, halfChestCm: 52, sleeveLengthCm: 20, halfBicepCm: 19, gsm: 180 };
    // body 2×76×56 = 8512 ; sleeves 2×23×42 = 1932 ; total 10444 cm²
    expect(knitAreaCm2(g)).toBe(10444);
    // 1.0444 m² × 180 g = 187.99 g → +8 % = 203.03 g
    expect(knitKgPerPiece(g, 8)).toBeCloseTo(0.20303, 4);
  });
  it('splits quantity by ratios with largest remainder and keeps the total', () => {
    const v = splitByRatios(1001, [{ id: 'a', ratioPct: 50 }, { id: 'b', ratioPct: 50 }], [{ code: 'S', ratioPct: 33.33 }, { code: 'M', ratioPct: 33.33 }, { code: 'L', ratioPct: 33.34 }]);
    expect(v.reduce((a, x) => a + x.quantity, 0)).toBe(1001);
    expect(v).toHaveLength(6);
  });
  it('applies grading and colour uplift to fabric', () => {
    const m = fabricByColour([{ colourId: 'x', sizeCode: 'XL', quantity: 100 }], 0.2, () => 1.1, () => 5);
    expect(m.get('x')).toBeCloseTo(100 * 0.2 * 1.1 * 1.05, 6);
  });
  it('reports ratio totals', () => expect(ratioTotal([{ ratioPct: 40 }, { ratioPct: 59.99 }])).toBe(99.99));
});

describe('costing', () => {
  const comps = [
    { component_type: 'fabric' as const, description: 'f', uom: 'kg', qty_per_pc: 0.2, rate_inr: 400, wastage_pct: 8 },
    { component_type: 'labour' as const, description: 'cm', uom: 'min', qty_per_pc: 10, rate_inr: 6, wastage_pct: 0 },
  ];
  it('matches the documented formula', () => {
    expect(componentAmount(comps[0])).toBeCloseTo(86.4, 4);
    const r = computeCosting({ components: comps, overheadPct: 10, financePct: 2, commissionPct: 3, targetMarginPct: 15, fxRate: 88 });
    expect(r.directInr).toBe(146.4);
    expect(r.totalInr).toBeCloseTo(146.4 * 1.1 * 1.02, 2);
    expect(r.totalUsd).toBeCloseTo((146.4 * 1.1 * 1.02) / 88, 4);
    // suggested FOB rounded up to 0.05 achieves at least the target margin after commission
    expect(quoteMarginPct(r.suggestedFobUsd, r.totalUsd, 3)).toBeGreaterThanOrEqual(15);
  });
  it('rejects impossible margin + commission', () => {
    expect(() => computeCosting({ components: comps, overheadPct: 0, financePct: 0, commissionPct: 50, targetMarginPct: 50, fxRate: 88 })).toThrow();
  });
  it('fobForMargin inverts quoteMarginPct', () => {
    const fob = fobForMargin(2.5, 12, 3);
    expect(quoteMarginPct(fob, 2.5, 3)).toBeGreaterThanOrEqual(12);
  });
});

describe('capacity', () => {
  it('required minutes = qty × SAM ÷ efficiency', () => {
    expect(requiredMinutes([{ quantity: 10_000, sam: 8 }], 0.8)).toBe(100_000);
    expect(() => requiredMinutes([{ quantity: 1, sam: 1 }], 0)).toThrow();
  });
  it('changeover allowance uses the UCI style-change factor', () => {
    expect(changeoverMinutes(50_000, 100_000, 0.8)).toBe(12_500);
  });
  it('forward-fills free capacity and reports completion and slack', () => {
    const f = factory('a');
    const r = schedule(f, 250_000, TODAY, '2027-02-01'); // 100k free per week
    expect(r.completionDate).not.toBeNull();
    expect(r.shortfallMinutes).toBe(0);
    expect(r.slackDays!).toBeGreaterThan(0);
    // roughly 2.5 weeks of free capacity, first week pro-rated (Tue start)
    expect(diffDays(r.completionDate!, TODAY)).toBeGreaterThanOrEqual(17);
    expect(diffDays(r.completionDate!, TODAY)).toBeLessThanOrEqual(21);
  });
  it('flags shortfall when demand exceeds free capacity before deadline', () => {
    const r = schedule(factory('a'), 500_000, TODAY, addDays(TODAY, 14));
    expect(r.shortfallMinutes).toBeGreaterThan(0);
    expect(r.loadPctOfFree).toBeGreaterThan(100);
  });
  it('displaces latest ex-factory commitments first', () => {
    const ws = weekStart(TODAY);
    const d = displacedCommitments([{ week_start: ws, available_minutes: 100, committed_minutes: 80 }],
      [{ sales_order_id: 'x', order_no: 'X', ex_factory_date: '2027-01-10', week_start: ws, minutes: 40 },
       { sales_order_id: 'y', order_no: 'Y', ex_factory_date: '2027-03-10', week_start: ws, minutes: 40 }],
      new Map([[ws, 50]]), 10);
    expect(d).toHaveLength(1);
    expect(d[0].order_no).toBe('Y');
    expect(d[0].displaced_minutes).toBe(30);
    expect(d[0].est_slip_days).toBe(3);
  });
});

describe('probability', () => {
  it('interpolates the ECDF', () => {
    expect(ecdfAt(DEFAULT_PARAMS.attainmentEcdf, 1.0)).toBeCloseTo(0.1795, 4);
    expect(ecdfAt(DEFAULT_PARAMS.attainmentEcdf, 0)).toBe(0);
    expect(ecdfAt(DEFAULT_PARAMS.attainmentEcdf, 2)).toBe(1);
  });
  it('more slack → higher probability; zero horizon → 0', () => {
    const a = productionOnTimeProbability(DEFAULT_PARAMS.attainmentEcdf, 20, 0);
    const b = productionOnTimeProbability(DEFAULT_PARAMS.attainmentEcdf, 20, 10);
    expect(b).toBeGreaterThan(a);
    expect(productionOnTimeProbability(DEFAULT_PARAMS.attainmentEcdf, 20, -25)).toBe(0);
    expect(onTimeProbability(DEFAULT_PARAMS.attainmentEcdf, DEFAULT_PARAMS.handoverDelayDist, 20, 10)).toBeLessThanOrEqual(b);
  });
});

describe('feasibility engine', () => {
  it('accepts a comfortable order', () => {
    const r = assessFeasibility(order(10_000, '2027-03-15'), ctx());
    expect(r.checks).toHaveLength(7);
    expect(r.checks.find((c) => c.key === 'capacity')!.status).toBe('pass');
    expect(['accept', 'accept_with_conditions']).toContain(r.primary.recommendation);
  });
  it('recommends another factory when the assessed one is full', () => {
    const full = factory('a', { weeks: weeks(TODAY, 30, 200_000, 199_000) });
    const free = factory('b', { weeks: weeks(TODAY, 30, 200_000, 20_000) });
    const r = assessFeasibility(order(40_000, '2027-02-15'), ctx({ factories: [full, free] }), 'a');
    expect(r.checks.find((c) => c.key === 'capacity')!.status).toBe('fail');
    expect(r.primary.recommendation).toBe('allocate_other_factory');
    expect(r.primary.params?.factory_name).toBe('Factory b');
  });
  it('recommends a split when no single factory can make it', () => {
    const f1 = factory('a', { weeks: weeks(TODAY, 30, 200_000, 150_000) });
    const f2 = factory('b', { weeks: weeks(TODAY, 30, 200_000, 150_000) });
    const r = assessFeasibility(order(60_000, '2027-02-20'), ctx({ factories: [f1, f2] }), 'a');
    expect(r.primary.recommendation).toBe('split_order');
    const split = r.primary.params!.split as { quantity: number }[];
    expect(split.reduce((a, s) => a + s.quantity, 0)).toBe(60_000);
  });
  it('recommends revised delivery with an earliest date when nobody can make it', () => {
    const r = assessFeasibility(order(200_000, addDays(TODAY, 20)), ctx());
    expect(r.primary.recommendation).toBe('negotiate_delivery');
    expect(r.earliestFeasibleDate! > addDays(TODAY, 20)).toBe(true);
  });
  it('rejects when Finance has the buyer on hold', () => {
    const r = assessFeasibility(order(10_000, '2027-03-15'), ctx({ credit: { credit_limit_usd: 100_000, exposure_excl_order_usd: 0, overdue_usd: 5_000, credit_status: 'hold' } }));
    expect(r.primary.recommendation).toBe('reject');
  });
  it('asks for conditions when credit headroom is exceeded', () => {
    const r = assessFeasibility(order(10_000, '2027-03-15'), ctx({ credit: { credit_limit_usd: 20_000, exposure_excl_order_usd: 0, overdue_usd: 0, credit_status: 'ok' } }));
    expect(r.checks.find((c) => c.key === 'credit')!.status).toBe('fail');
    expect(r.primary.recommendation).toBe('accept_with_conditions');
    expect(r.primary.rule).toBe('R6');
  });
  it('credit exactly at the limit is not a failure', () => {
    const r = assessFeasibility(order(10_000, '2027-03-15'), ctx({ credit: { credit_limit_usd: 30_000, exposure_excl_order_usd: 0, overdue_usd: 0, credit_status: 'ok' } }));
    expect(r.checks.find((c) => c.key === 'credit')!.status).not.toBe('fail');
  });
  it('flags renegotiation for a loss-making price', () => {
    const o = order(10_000, '2027-03-15');
    o.lines[0].unit_price_usd = 2.2; // cost 200 INR / 88 = 2.27 USD
    const r = assessFeasibility(o, ctx());
    expect(r.checks.find((c) => c.key === 'profitability')!.status).toBe('fail');
    expect(r.primary.recommendation).toBe('renegotiate_price_qty');
    expect(r.primary.params?.price_for_floor as number).toBeGreaterThan(2.27);
  });
  it('material shortage uses POs and then lead time', () => {
    const c = ctx({ materials: [{ id: 'm1', code: 'FAB', name: 'f', category_code: 'TEE', colour_id: 'blk', uom: 'kg', lead_days: 30, central_free: 500, factory_free: {}, incoming: [{ quantity: 1000, eta: addDays(TODAY, 10), status: 'ordered' }] }] });
    const ev = evaluateFactory(order(10_000, '2027-03-15'), c.factories[0], c);
    // need 2000 kg: 500 stock + 1000 PO + 500 new procurement at 30 days
    expect(ev.material.lines[0].to_procure).toBe(500);
    expect(ev.material.readyDate).toBe(addDays(TODAY, 30));
    expect(ev.startDate).toBe(addDays(TODAY, 33));
  });
  it('zero quantity costs nothing and needs no capacity', () => {
    const m = orderMetrics(order(0, '2027-03-15'), ctx());
    expect(m.totalQty).toBe(0);
    expect(m.marginPct).toBe(0);
  });
});

describe('allocation', () => {
  it('excludes incapable factories and prefers the higher score', () => {
    const noTee = factory('c', { capabilities: [{ category_code: 'DENIM', efficiency: 0.6, is_specialised: true }] });
    const cheap = factory('b', { cost_per_minute_inr: 4, weeks: weeks(TODAY, 30, 200_000, 50_000) });
    const r = scoreFactories(order(10_000, '2027-03-15'), ctx({ factories: [factory('a'), cheap, noTee] }));
    expect(r.factories.find((f) => f.evaluation.factory_id === 'c')!.eligible).toBe(false);
    expect(r.recommendation.type).toBe('single');
    expect(r.recommendation.lines[0].factory_id).toBe('b');
  });
});

describe('change impact simulator', () => {
  it('quantity increase raises fabric, SAH, value and keeps ratios', () => {
    const o = order(10_000, '2027-03-15');
    o.lines[0].variants = [{ colourId: 'blk', sizeCode: 'S', quantity: 4000 }, { colourId: 'blk', sizeCode: 'M', quantity: 6000 }];
    const r = simulate(o, { totalQuantity: 15_000 }, ctx(), 'a');
    expect(r.after.totalQty).toBe(15_000);
    expect(r.after.sah).toBeGreaterThan(r.before.sah);
    expect(r.after.fabricByColour[0].required).toBeCloseTo(r.before.fabricByColour[0].required * 1.5, 1);
    expect(r.amendmentType).toBe('quantity');
    const s = r.changes.variants!.find((v) => v.size_code === 'S')!;
    expect(s.quantity).toBe(6000);
  });
  it('validates ratio totals and past dates', () => {
    const r = simulate(order(1000, '2027-03-15'), { sizeRatios: { S: 40, M: 50 }, exFactoryDate: '2020-01-01' }, ctx(), 'a');
    expect(r.warnings.length).toBe(2);
  });
  it('SAM increase raises cost and lowers margin', () => {
    const r = simulate(order(10_000, '2027-03-15'), { specs: { s1: { sam: 10 } } }, ctx(), 'a');
    expect(r.after.costUsd).toBeGreaterThan(r.before.costUsd);
    expect(r.after.marginPct).toBeLessThan(r.before.marginPct);
    expect(r.amendmentType).toBe('specification');
  });
});

describe('risk rules', () => {
  it('maps slip to severity and penalty', () => {
    expect(severityFromSlip(12)).toBe('critical');
    expect(severityFromSlip(5)).toBe('high');
    expect(severityFromSlip(1)).toBe('medium');
    expect(penaltyExposure(100_000, 2, 8)).toBe(4000);
    expect(penaltyExposure(100_000, 2, 0)).toBe(0);
  });
  it('detects slip, material and allocation risks', () => {
    const r = detectRisks([{ id: 'o', order_no: 'SO', status: 'confirmed', total_value_usd: 50_000, ex_factory_date: '2027-01-10', days_to_ex_factory: 25, projected_slip_days: 6, late_penalty_pct_per_week: 1, credit_status: 'ok', has_allocation: false }],
      [{ sales_order_id: 'o', milestone_code: 'material_ready', planned_date: '2026-11-20', forecast_date: '2026-11-26', actual_date: null, notes: 'Mill delay', slip_days: 6 }], TODAY);
    expect(r.map((x) => x.rule_code).sort()).toEqual(['MAT_LATE', 'MS_SLIP', 'NO_ALLOCATION']);
  });
});

describe('risk explanation', () => {
  const m = (code: string, seq: number, slip: number, over: Partial<ExplainMilestone> = {}): ExplainMilestone => ({
    milestone_code: code, milestone_name: code, owner_dept: 'PROC', seq, planned_date: '2026-11-20', forecast_date: null, actual_date: null, notes: null, slip_days: slip, status: slip > 0 ? 'delayed' : 'pending', ...over,
  });
  const o = { status: 'confirmed', risk_level: 'critical', projected_slip_days: 10, ex_factory_date: '2026-12-28', projected_ex_factory: '2027-01-07', total_value_usd: 70_000 };
  it('names the driving milestone and the threshold', () => {
    const e = explainRiskLevel(o, [m('order_confirmation', 1, 0, { actual_date: '2026-10-01' }), m('material_ready', 2, 10, { notes: 'Mill dyeing delay' }), m('production', 4, 2)], [], 1);
    expect(e.drivers[0].milestone_code).toBe('material_ready');
    expect(e.reasons[0].severity).toBe('critical');
    expect(e.reasons[0].text).toContain('≥ 10');
    expect(e.headline).toContain('material_ready');
    expect(e.headline).toContain('Mill dyeing delay');
    expect(e.penaltyUsd).toBe(1400);
  });
  it('explains a level that comes only from an open risk', () => {
    const e = explainRiskLevel({ ...o, risk_level: 'high', projected_slip_days: 0 }, [], [{ risk_no: 'RK-1', title: 'Final inspection failed', description: 'AQL exceeded', severity: 'high', status: 'open', category: 'quality' }], 1);
    expect(e.reasons).toHaveLength(1);
    expect(e.headline).toBe('Final inspection failed');
  });
  it('shows a completed-late milestone when it carries the slip', () => {
    const e = explainRiskLevel({ ...o, risk_level: 'medium', projected_slip_days: 3 }, [m('production', 4, 3, { actual_date: '2026-11-25' }), m('quality_clearance', 5, 0)], [], 1);
    expect(e.drivers[0].carried).toBe(true);
  });
});

describe('in-production orders plan only remaining work', () => {
  const inProd = (qty: number, sewnPct: number, exf: string) => ({
    ...order(qty, exf),
    progress: { materialInHouseQty: qty, materialReadyDate: '2026-11-10', producedQty: Math.round((qty * sewnPct) / 100), productionStarted: true },
  });
  it('treats received fabric as in-house and plans only unsewn pieces, without a changeover', () => {
    const c = ctx({ factories: [factory('a', { knownStyleIds: [] })], materials: [] });
    const fresh = evaluateFactory(order(12_000, '2027-02-15'), c.factories[0], c);
    const ev = evaluateFactory(inProd(12_000, 62, '2027-02-15'), c.factories[0], c);
    expect(ev.material.allInHouse).toBe(true);
    expect(ev.material.readyDate).toBe('2026-11-10'); // the date it was received
    expect(ev.startDate).toBe(TODAY);
    expect(ev.changeoverMinutes).toBe(0);
    expect(ev.producedQty).toBe(7440);
    expect(ev.remainingQty).toBe(4560);
    expect(ev.baseMinutes).toBe(Math.round(((12_000 * 8) / 0.7) * 0.38));
    expect(fresh.material.allInHouse).toBe(false); // without progress the same order would need fabric bought
    expect(ev.slackDays!).toBeGreaterThan(fresh.slackDays ?? -999);
  });
  it('a quantity increase on an in-production order needs new fabric and capacity only for the extra pieces', () => {
    const c = ctx();
    const r = simulate(inProd(10_000, 50, '2027-03-15'), { totalQuantity: 12_000 }, c, 'a');
    expect(r.before.remainingQty).toBe(5000);
    expect(r.after.producedQty).toBe(5000);
    expect(r.after.remainingQty).toBe(7000);
    // total requirement covers 12 000 pcs; 10 000 pcs of it is already in-house
    expect(r.after.fabricByColour[0].required).toBeCloseTo(12_000 * 0.2, 1);
  });
  it('reports a passed production deadline instead of a 999 % load', () => {
    const r = simulate(inProd(12_000, 62, addDays(TODAY, 3)), { exFactoryDate: addDays(TODAY, 60) }, ctx(), 'a');
    expect(r.before.deadlinePassed).toBe(true);
    expect(r.before.loadPct).toBeNull();
    expect(r.after.deadlinePassed).toBe(false);
    expect(r.after.loadPct).not.toBeNull();
  });
});
