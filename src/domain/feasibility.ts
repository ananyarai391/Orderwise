/**
 * Intelligent Order Feasibility Engine — deterministic checks + transparent decision table.
 *
 * Seven checks, each pass / warn / fail with the numbers behind it:
 *   material, capacity, efficiency (on-time probability), lead time, profitability, existing commitments, credit.
 *
 * Decision table (first matching rule wins; every other applicable option is listed as an alternative):
 *   R1 credit status = HOLD                                   → Reject (alt: accept only against 100 % advance / LC)
 *   R2 margin < critical floor                                → Renegotiate price/quantity (price for floor margin given)
 *   R3 assessed factory cannot meet deadline, another can     → Allocate to another factory
 *   R4 no single factory can, combined capacity can           → Split the order
 *   R5 nobody can meet the date                               → Negotiate revised delivery (earliest feasible date given)
 *   R6 credit headroom exceeded                               → Accept with conditions (LC / advance for excess)
 *   R7 margin below floor (but above critical)                → Renegotiate price (or accept with approval)
 *   R8 any warning                                            → Accept with conditions (conditions listed)
 *   R9 all checks pass                                        → Accept
 */
import { addDays, diffDays, humanDate } from './dates';
import { round } from './consumption';
import { fobForMargin } from './costing';
import { evaluateFactory, orderMetrics, type DecisionContext, type FactoryEvaluation, type OrderInput, type OrderMetrics } from './evaluate';
import { scoreFactories, type AllocationResult } from './allocation';

export type CheckStatus = 'pass' | 'warn' | 'fail';
export type CheckKey = 'material' | 'capacity' | 'efficiency' | 'lead_time' | 'profitability' | 'commitments' | 'credit';
export type Recommendation = 'accept' | 'accept_with_conditions' | 'negotiate_delivery' | 'split_order' | 'allocate_other_factory' | 'renegotiate_price_qty' | 'reject';

export const RECOMMENDATION_LABELS: Record<Recommendation, string> = {
  accept: 'Accept',
  accept_with_conditions: 'Accept with conditions',
  negotiate_delivery: 'Negotiate revised delivery',
  split_order: 'Split the order',
  allocate_other_factory: 'Allocate to another factory',
  renegotiate_price_qty: 'Renegotiate price or quantity',
  reject: 'Reject',
};

export interface Check {
  key: CheckKey;
  label: string;
  status: CheckStatus;
  summary: string;
  detail: string[];
  metrics: Record<string, string | number | null>;
}

export interface Option { recommendation: Recommendation; rule: string; reasons: string[]; params?: Record<string, unknown> }

export interface FeasibilityResult {
  assessedFactoryId: string;
  assessedFactoryName: string;
  metrics: OrderMetrics;
  evaluation: FactoryEvaluation;
  checks: Check[];
  overall: CheckStatus;
  primary: Option;
  alternatives: Option[];
  onTimeProbability: number;
  earliestFeasibleDate: string | null;
  allocation: AllocationResult;
  creditAfter: { exposure: number; limit: number; headroom: number; status: string };
}

const worst = (a: CheckStatus[]): CheckStatus => (a.includes('fail') ? 'fail' : a.includes('warn') ? 'warn' : 'pass');
const usd = (n: number) => `USD ${Math.round(n).toLocaleString('en-US')}`;

export function assessFeasibility(order: OrderInput, ctx: DecisionContext, factoryId?: string | null): FeasibilityResult {
  const metrics = orderMetrics(order, ctx);
  const allocation = scoreFactories(order, ctx);
  const ranked = allocation.factories.filter((f) => f.eligible).sort((a, b) => b.weighted - a.weighted);
  const chosen = factoryId ? ctx.factories.find((f) => f.id === factoryId) : ctx.factories.find((f) => f.id === ranked[0]?.evaluation.factory_id);
  if (!chosen) throw new Error('No factory is capable of producing this order');
  const ev = allocation.factories.find((f) => f.evaluation.factory_id === chosen.id)?.evaluation ?? evaluateFactory(order, chosen, ctx, metrics);
  const p = ctx.params;
  const checks: Check[] = [];

  // 1. Material
  {
    const late = ev.material.readyDate > addDays(ev.deadline, -1);
    const status: CheckStatus = ev.material.fromStockOnly ? 'pass' : late ? 'fail' : 'warn';
    checks.push({
      key: 'material', label: 'Material availability', status,
      summary: ev.material.allInHouse ? `Fabric already in-house for this order${ev.material.lines[0]?.ready_date ? ` (received ${humanDate(ev.material.lines[0].ready_date)})` : ''}` : ev.material.fromStockOnly ? 'All fabric available from stock' : late ? `Fabric only ready ${humanDate(ev.material.readyDate)}, after the production deadline ${humanDate(ev.deadline)}` : `Fabric depends on open/new procurement — ready ${humanDate(ev.material.readyDate)}`,
      detail: ev.material.lines.map((l) => l.source === 'in_house' ? `${l.colour_name}: ${l.required.toLocaleString()} ${l.uom} already received for this order` : `${l.colour_name} (${l.material_code ?? 'no material master'}): need ${l.required.toLocaleString()} ${l.uom}${l.in_house ? ` (${l.in_house.toLocaleString()} already in-house)` : ''}, free ${l.free_stock.toLocaleString()}, from POs ${l.incoming_used.toLocaleString()}, to procure ${l.to_procure.toLocaleString()} → ready ${humanDate(l.ready_date)}`),
      metrics: { ready_date: ev.material.readyDate, lines: ev.material.lines.length },
    });
  }
  // 2. Capacity
  {
    const s = ev.schedule;
    const status: CheckStatus = !ev.capable || !s?.completionDate || (ev.slackDays ?? -1) < 0 ? 'fail' : s.loadPctOfFree > p.capacityPassLoadPct ? 'warn' : 'pass';
    checks.push({
      key: 'capacity', label: 'Factory capacity', status,
      summary: !ev.capable ? `${ev.factory_name} is not set up for ${ev.missingCategories.join(', ')}` :
        ev.deadlinePassed ? `Production deadline ${humanDate(ev.deadline)} has already passed — ${ev.remainingQty.toLocaleString()} pcs (${ev.sah.toLocaleString()} SAH) still to sew at ${ev.factory_name}` :
        `${ev.sah.toLocaleString()} SAH needs ${s?.loadPctOfFree}% of ${ev.factory_name}'s free capacity between ${humanDate(ev.startDate)} and ${humanDate(ev.deadline)}`,
      detail: s ? [
        ev.inProduction ? `In production: ${ev.producedQty.toLocaleString()} of ${(ev.producedQty + ev.remainingQty).toLocaleString()} pcs already sewn — only the remaining ${ev.remainingQty.toLocaleString()} pcs are planned` : '',
        `Required ${ev.requiredMinutes.toLocaleString()} min = ${ev.baseMinutes.toLocaleString()} (qty × SAM ÷ efficiency) + ${ev.changeoverMinutes.toLocaleString()} changeover`,
        `Free minutes before deadline (PPC snapshot): ${s.freeMinutesToDeadline.toLocaleString()}`,
        s.shortfallMinutes > 0 ? `Shortfall ${s.shortfallMinutes.toLocaleString()} min` : `Planned completion ${humanDate(s.completionDate)}`,
        s.usedBeyondHorizon ? 'Uses weeks beyond the PPC capacity horizon (nominal capacity assumed)' : '',
      ].filter(Boolean) : [],
      metrics: { load_pct: s?.loadPctOfFree ?? null, required_min: ev.requiredMinutes, free_min: s?.freeMinutesToDeadline ?? null, completion: s?.completionDate ?? null },
    });
  }
  // 3. Efficiency → on-time probability
  {
    const pr = ev.onTimeProbability;
    const status: CheckStatus = pr >= p.onTimePassProbability ? 'pass' : pr >= p.onTimeWarnProbability ? 'warn' : 'fail';
    checks.push({
      key: 'efficiency', label: 'Historical efficiency & on-time probability', status,
      summary: `${(pr * 100).toFixed(0)}% probability of meeting ex-factory at ${(ev.efficiency * 100).toFixed(0)}% planned efficiency`,
      detail: [
        `Production ${ev.schedule?.productionDays ?? '—'} days with ${ev.slackDays ?? '—'} days slack before the production deadline`,
        'Probability combines historical sewing-line attainment against plan with the typical slip of the dispatch-to-port hand-over',
        ev.newStyle ? `New style for this factory: first-week changeover at ${(p.styleChangeFactor * 100).toFixed(0)}% productivity` : 'Style previously produced at this factory',
      ],
      metrics: { on_time_probability: pr, efficiency: ev.efficiency },
    });
  }
  // 4. Lead time
  let earliest: string | null = ev.earliestExFactory;
  {
    const slack = ev.slackDays;
    const status: CheckStatus = slack === null || slack < 0 ? 'fail' : slack < p.leadTimeSlackPassDays ? 'warn' : 'pass';
    const available = diffDays(order.ex_factory_date, ctx.today);
    checks.push({
      key: 'lead_time', label: 'Delivery lead time', status,
      summary: slack === null ? 'Cannot be completed within the planning horizon' : slack >= 0 ? `${slack} day(s) slack; ${available} days to ex-factory` : `Short by ${-slack} day(s); earliest feasible ex-factory ${humanDate(earliest)}`,
      detail: [
        `Material ready ${humanDate(ev.material.readyDate)}${ev.material.fromStockOnly ? '' : ` + ${p.materialBufferDays}-day in-house buffer`} → production start ${humanDate(ev.startDate)}`,
        `Production deadline = ex-factory ${humanDate(order.ex_factory_date)} − ${ctx.factories.find((f) => f.id === ev.factory_id)?.finishing_days} finishing/packing days = ${humanDate(ev.deadline)}`,
        earliest ? `Earliest feasible ex-factory at ${ev.factory_name}: ${humanDate(earliest)}` : '',
      ].filter(Boolean),
      metrics: { slack_days: slack, earliest_ex_factory: earliest, days_available: available },
    });
  }
  // 5. Profitability
  const priceForFloor = metrics.totalQty > 0 ? fobForMargin(metrics.costUsd / metrics.totalQty, p.marginFloorPct, 0) : 0;
  {
    const m = metrics.marginPct;
    const status: CheckStatus = m >= p.marginFloorPct ? 'pass' : m >= p.marginCriticalPct ? 'warn' : 'fail';
    checks.push({
      key: 'profitability', label: 'Profitability', status,
      summary: `Margin ${m}% on ${usd(metrics.valueUsd)} (floor ${p.marginFloorPct}%, critical ${p.marginCriticalPct}%)`,
      detail: [
        `Order value ${usd(metrics.valueUsd)}, estimated cost ${usd(metrics.costUsd)} (from order specs)`,
        `At ${ev.factory_name}'s CM cost the margin would be ${ev.marginPct}%`,
        m < p.marginFloorPct ? `Average FOB needed for ${p.marginFloorPct}% margin: USD ${priceForFloor.toFixed(2)}/pc` : '',
      ].filter(Boolean),
      metrics: { margin_pct: m, factory_margin_pct: ev.marginPct, price_for_floor: priceForFloor },
    });
  }
  // 6. Commitments
  {
    const s = ev.schedule;
    // Deadline already passed: there is no window to force the work into, so the remaining pieces are planned only
    // into free capacity in the coming weeks — other orders are not displaced; the lateness shows in lead time.
    const shortfall = !ev.deadlinePassed && !!s && s.shortfallMinutes > 0;
    const status: CheckStatus = ev.displaced.length > 0 || shortfall ? 'fail' : !ev.deadlinePassed && s && s.loadPctOfFree > p.capacityPassLoadPct ? 'warn' : 'pass';
    checks.push({
      key: 'commitments', label: 'Existing commitments', status,
      summary: ev.displaced.length ? `Forcing this order in would displace ${ev.displaced.length} committed order(s)`
        : shortfall ? `Short of ${Math.round(s!.shortfallMinutes / 60).toLocaleString()} SAH before the deadline even after displacing other work`
        : ev.deadlinePassed ? `Remaining work is planned into free capacity only${s?.completionDate ? ` (completes ${humanDate(s.completionDate)})` : ''} — no other order is displaced`
        : status === 'warn' ? 'Fits, but leaves little buffer for existing orders' : 'No impact on existing commitments',
      detail: ev.displaced.map((d) => `${d.order_no} (ex-factory ${humanDate(d.ex_factory_date)}): ${d.displaced_minutes.toLocaleString()} min displaced ≈ ${d.est_slip_days} day(s) slip`),
      metrics: { displaced_orders: ev.displaced.length },
    });
  }
  // 7. Credit
  const exposureAfter = ctx.credit.exposure_excl_order_usd + metrics.valueUsd;
  const headroom = ctx.credit.credit_limit_usd - exposureAfter;
  {
    const watchLine = ctx.credit.credit_limit_usd * (p.creditWatchHeadroomPct / 100);
    const status: CheckStatus = ctx.credit.credit_status === 'hold' || headroom < 0 ? 'fail' : ctx.credit.credit_status === 'watch' || headroom < watchLine || ctx.credit.overdue_usd > 0 ? 'warn' : 'pass';
    checks.push({
      key: 'credit', label: 'Buyer credit status', status,
      summary: `Exposure after order ${usd(exposureAfter)} vs limit ${usd(ctx.credit.credit_limit_usd)} — Finance status ${ctx.credit.credit_status.toUpperCase()}`,
      detail: [
        `Existing exposure (outstanding + open orders) ${usd(ctx.credit.exposure_excl_order_usd)}; this order ${usd(metrics.valueUsd)}`,
        `Headroom after order ${usd(headroom)}`,
        ctx.credit.overdue_usd > 0 ? `Overdue receivables ${usd(ctx.credit.overdue_usd)}` : 'No overdue receivables',
      ],
      metrics: { exposure_after: round(exposureAfter, 0), headroom: round(headroom, 0), status: ctx.credit.credit_status },
    });
  }

  // Decision table
  const st = Object.fromEntries(checks.map((c) => [c.key, c.status])) as Record<CheckKey, CheckStatus>;
  const capFail = st.capacity === 'fail' || st.lead_time === 'fail' || st.material === 'fail';
  const otherFactory = allocation.factories
    .filter((f) => f.feasibleAlone && f.evaluation.factory_id !== ev.factory_id && f.evaluation.material.readyDate <= f.evaluation.deadline)
    .sort((a, b) => b.weighted - a.weighted)[0];
  const split = allocation.recommendation.type === 'split' ? allocation.recommendation.lines : null;
  const bestEarliest = allocation.factories
    .map((f) => f.evaluation.earliestExFactory)
    .filter((d): d is string => !!d)
    .sort()[0] ?? earliest;
  if (capFail && bestEarliest) earliest = bestEarliest;
  const options: Option[] = [];
  const failReasons = checks.filter((c) => c.status === 'fail').map((c) => `${c.label}: ${c.summary}`);
  const warnReasons = checks.filter((c) => c.status === 'warn').map((c) => `${c.label}: ${c.summary}`);

  if (ctx.credit.credit_status === 'hold')
    options.push({ recommendation: 'reject', rule: 'R1', reasons: ['Finance has the buyer on credit HOLD', ...failReasons] });
  if (st.profitability === 'fail')
    options.push({ recommendation: 'renegotiate_price_qty', rule: 'R2', reasons: [`Margin ${metrics.marginPct}% is below the critical floor ${p.marginCriticalPct}%`, `Average FOB of USD ${priceForFloor.toFixed(2)}/pc needed for ${p.marginFloorPct}%`], params: { price_for_floor: priceForFloor } });
  if (capFail && otherFactory)
    options.push({ recommendation: 'allocate_other_factory', rule: 'R3', reasons: [`${ev.factory_name} cannot meet ${humanDate(order.ex_factory_date)}`, `${otherFactory.evaluation.factory_name} can finish with ${otherFactory.evaluation.slackDays} day(s) slack (score ${otherFactory.weighted})`], params: { factory_id: otherFactory.evaluation.factory_id, factory_name: otherFactory.evaluation.factory_name } });
  if (capFail && !otherFactory && split)
    options.push({ recommendation: 'split_order', rule: 'R4', reasons: ['No single factory can complete on time', ...split.map((l) => `${l.factory_code}: ${l.quantity.toLocaleString()} pcs`)], params: { split } });
  if (capFail)
    options.push({ recommendation: 'negotiate_delivery', rule: 'R5', reasons: [`Earliest feasible ex-factory ${earliest ? humanDate(earliest) : 'beyond planning horizon'} vs requested ${humanDate(order.ex_factory_date)}`, ...failReasons.filter((r) => !r.startsWith('Profitability') && !r.startsWith('Buyer credit'))], params: { earliest_ex_factory: earliest } });
  if (ev.maxQtyByDeadline > 0 && ev.maxQtyByDeadline < metrics.totalQty && capFail)
    options.push({ recommendation: 'renegotiate_price_qty', rule: 'R5b', reasons: [ev.inProduction && ev.deadlinePassed
      ? `Part shipment: ${ev.producedQty.toLocaleString()} of ${metrics.totalQty.toLocaleString()} pcs are already sewn — ship them on the original date and agree a later date for the remaining ${ev.remainingQty.toLocaleString()} pcs, or reduce the quantity`
      : `${ev.factory_name} can complete ${ev.maxQtyByDeadline.toLocaleString()} of ${metrics.totalQty.toLocaleString()} pcs by the deadline`], params: { max_qty: ev.maxQtyByDeadline } });
  if (st.credit === 'fail' && ctx.credit.credit_status !== 'hold')
    options.push({ recommendation: 'accept_with_conditions', rule: 'R6', reasons: [`Credit headroom exceeded by ${usd(-headroom)} — require LC or advance for the excess`] , params: { advance_usd: round(-headroom, 0) } });
  if (st.profitability === 'warn')
    options.push({ recommendation: 'renegotiate_price_qty', rule: 'R7', reasons: [`Margin ${metrics.marginPct}% is below the ${p.marginFloorPct}% floor — renegotiate to USD ${priceForFloor.toFixed(2)}/pc or accept with Sales Manager approval`], params: { price_for_floor: priceForFloor } });
  if (warnReasons.length)
    options.push({ recommendation: 'accept_with_conditions', rule: 'R8', reasons: warnReasons });
  if (!failReasons.length && !warnReasons.length)
    options.push({ recommendation: 'accept', rule: 'R9', reasons: ['All seven checks pass'] });
  if (!options.length) options.push({ recommendation: 'accept_with_conditions', rule: 'R8', reasons: failReasons });

  const [primary, ...rest] = options;
  const seen = new Set<string>([primary.recommendation + primary.rule]);
  const alternatives = rest.filter((o) => (seen.has(o.recommendation + o.rule) ? false : (seen.add(o.recommendation + o.rule), true)));

  return {
    assessedFactoryId: ev.factory_id,
    assessedFactoryName: ev.factory_name,
    metrics,
    evaluation: ev,
    checks,
    overall: worst(checks.map((c) => c.status)),
    primary,
    alternatives,
    onTimeProbability: ev.onTimeProbability,
    earliestFeasibleDate: earliest,
    allocation,
    creditAfter: { exposure: round(exposureAfter, 0), limit: ctx.credit.credit_limit_usd, headroom: round(headroom, 0), status: ctx.credit.credit_status },
  };
}
