/**
 * Per-factory evaluation of an order — shared by the Feasibility Engine, Change Impact Simulator and
 * Multi-Factory Allocation so all three give the same numbers for the same inputs.
 */
import { addDays, diffDays, maxIso } from './dates';
import { fabricByColour, round, type VariantQty } from './consumption';
import { averageWeeklyFree, changeoverMinutes, displacedCommitments, schedule, type Commitment, type FactoryCapacityProfile, type ScheduleResult } from './capacity';
import { onTimeProbability } from './probability';
import type { Params } from './params';

export interface OrderLine {
  style_id: string;
  style_code: string;
  category_code: string;
  sam: number;
  /** Fabric weight (knit); used to scale consumption when GSM changes. */
  gsm?: number | null;
  fabric_per_pc: number;
  fabric_uom: 'kg' | 'm';
  fabric_rate_inr: number;
  trims_cost_inr: number;
  wash_print_inr: number;
  /** CM labour inside cost_per_pc_inr (before overhead/finance). */
  cm_cost_inr: number;
  /** Full cost per piece in INR incl. overhead, finance, commission. */
  cost_per_pc_inr: number;
  unit_price_usd: number;
  variants: VariantQty[];
}

/**
 * Work already done on an order (from its milestones). Without it an in-production order would be planned
 * as if fabric had to be bought and every piece sewn again.
 */
export interface OrderProgress {
  /** Pieces whose fabric is already in-house (material-ready milestone completed). */
  materialInHouseQty: number;
  materialReadyDate?: string | null;
  /** Pieces already sewn = production progress % × order quantity (all, once production is complete). */
  producedQty: number;
  productionStarted: boolean;
}

export interface OrderInput {
  id?: string;
  order_no?: string;
  buyer_id: string;
  order_date: string;
  ex_factory_date: string;
  delivery_date: string;
  lines: OrderLine[];
  progress?: OrderProgress;
}

export interface FactoryInput extends FactoryCapacityProfile {
  location: string;
  cluster: string;
  cost_per_minute_inr: number;
  finishing_days: number;
  capabilities: { category_code: string; efficiency: number; is_specialised: boolean }[];
  commitments: Commitment[];
  knownStyleIds: string[];
}

export interface MaterialInput {
  id: string;
  code: string;
  name: string;
  category_code: string | null;
  colour_id: string | null;
  uom: string;
  lead_days: number;
  central_free: number;
  factory_free: Record<string, number>;
  incoming: { quantity: number; eta: string; status: string }[];
}

export interface CreditInput {
  credit_limit_usd: number;
  exposure_excl_order_usd: number;
  overdue_usd: number;
  credit_status: 'ok' | 'watch' | 'hold';
}

export interface DecisionContext {
  today: string;
  params: Params;
  fxRate: number;
  overheadPct: number;
  financePct: number;
  factories: FactoryInput[];
  materials: MaterialInput[];
  credit: CreditInput;
  gradingFactor: (sizeCode: string) => number;
  colourUplift: (colourId: string) => number;
  colourName: (colourId: string) => string;
  defaultMaterialLeadDays: number;
}

export interface OrderMetrics {
  totalQty: number;
  valueUsd: number;
  costUsd: number;
  marginPct: number;
  qtyByCategory: Record<string, number>;
  fabricNeeds: { material_code: string | null; material_id: string | null; category_code: string; colour_id: string; colour_name: string; uom: string; required: number }[];
}

export function orderMetrics(order: OrderInput, ctx: DecisionContext): OrderMetrics {
  let totalQty = 0;
  let value = 0;
  let costInr = 0;
  const qtyByCategory: Record<string, number> = {};
  const needs = new Map<string, OrderMetrics['fabricNeeds'][number]>();
  for (const l of order.lines) {
    const q = l.variants.reduce((a, v) => a + Math.max(0, v.quantity), 0);
    totalQty += q;
    value += q * l.unit_price_usd;
    costInr += q * l.cost_per_pc_inr;
    qtyByCategory[l.category_code] = (qtyByCategory[l.category_code] ?? 0) + q;
    const byColour = fabricByColour(l.variants, l.fabric_per_pc, ctx.gradingFactor, ctx.colourUplift);
    for (const [colourId, req] of byColour) {
      const mat = ctx.materials.find((m) => m.category_code === l.category_code && m.colour_id === colourId);
      const key = `${l.category_code}|${colourId}`;
      const prev = needs.get(key);
      needs.set(key, {
        material_code: mat?.code ?? null,
        material_id: mat?.id ?? null,
        category_code: l.category_code,
        colour_id: colourId,
        colour_name: ctx.colourName(colourId),
        uom: l.fabric_uom,
        required: round((prev?.required ?? 0) + req, 3),
      });
    }
  }
  const costUsd = costInr / ctx.fxRate;
  return {
    totalQty,
    valueUsd: round(value, 2),
    costUsd: round(costUsd, 2),
    marginPct: value > 0 ? round(((value - costUsd) / value) * 100, 2) : 0,
    qtyByCategory,
    fabricNeeds: [...needs.values()],
  };
}

export interface MaterialPlan {
  readyDate: string;
  fromStockOnly: boolean;
  lines: {
    material_code: string | null;
    colour_name: string;
    category_code: string;
    uom: string;
    required: number;
    /** Already received for this order (material-ready milestone done). */
    in_house: number;
    free_stock: number;
    incoming_used: number;
    to_procure: number;
    ready_date: string;
    source: 'in_house' | 'stock' | 'incoming' | 'new_procurement' | 'no_material_master';
  }[];
  /** True when every metre/kg the order needs is already in-house — nothing to buy. */
  allInHouse: boolean;
}

/**
 * When will fabric be in-house at a factory? Fabric already received for the order first (inHouseFraction of the
 * need), then free stock (factory store + central), then open POs by ETA, then new procurement at lead time.
 */
export function materialPlan(needs: OrderMetrics['fabricNeeds'], factoryId: string, ctx: DecisionContext, inHouseFraction = 0, inHouseDate?: string | null): MaterialPlan {
  let ready = ctx.today;
  let stockOnly = true;
  let allInHouse = needs.length > 0;
  const lines: MaterialPlan['lines'] = [];
  const frac = Math.max(0, Math.min(1, inHouseFraction));
  for (const n of needs) {
    const inHouse = round(n.required * frac, 3);
    const rest = n.required - inHouse;
    if (rest <= 0.001) {
      lines.push({ material_code: null, colour_name: n.colour_name, category_code: n.category_code, uom: n.uom, required: n.required, in_house: inHouse, free_stock: 0, incoming_used: 0, to_procure: 0, ready_date: inHouseDate ?? ctx.today, source: 'in_house' });
      continue;
    }
    allInHouse = false;
    const mat = n.material_id ? ctx.materials.find((m) => m.id === n.material_id) : undefined;
    if (!mat) {
      const d = addDays(ctx.today, ctx.defaultMaterialLeadDays);
      lines.push({ material_code: null, colour_name: n.colour_name, category_code: n.category_code, uom: n.uom, required: n.required, in_house: inHouse, free_stock: 0, incoming_used: 0, to_procure: round(rest, 2), ready_date: d, source: 'no_material_master' });
      ready = maxIso(ready, d);
      stockOnly = false;
      continue;
    }
    const free = (mat.factory_free[factoryId] ?? 0) + mat.central_free;
    let remaining = Math.max(0, rest - free);
    let lineReady = ctx.today;
    let incomingUsed = 0;
    let source: MaterialPlan['lines'][number]['source'] = 'stock';
    if (remaining > 0) {
      stockOnly = false;
      for (const inc of [...mat.incoming].sort((a, b) => a.eta.localeCompare(b.eta))) {
        if (remaining <= 0) break;
        const take = Math.min(inc.quantity, remaining);
        remaining -= take;
        incomingUsed += take;
        lineReady = maxIso(lineReady, inc.eta);
        source = 'incoming';
      }
      if (remaining > 0) {
        lineReady = maxIso(lineReady, addDays(ctx.today, mat.lead_days));
        source = 'new_procurement';
      }
    }
    lines.push({
      material_code: mat.code, colour_name: n.colour_name, category_code: n.category_code, uom: n.uom, required: n.required, in_house: inHouse,
      free_stock: round(free, 2), incoming_used: round(incomingUsed, 2), to_procure: round(remaining, 2), ready_date: lineReady, source,
    });
    ready = maxIso(ready, lineReady);
  }
  return { readyDate: allInHouse && inHouseDate ? inHouseDate : ready, fromStockOnly: stockOnly, lines, allInHouse };
}

export interface FactoryEvaluation {
  factory_id: string;
  factory_code: string;
  factory_name: string;
  capable: boolean;
  missingCategories: string[];
  specialised: boolean;
  efficiency: number;
  newStyle: boolean;
  baseMinutes: number;
  changeoverMinutes: number;
  requiredMinutes: number;
  sah: number;
  material: MaterialPlan;
  startDate: string;
  deadline: string;
  schedule: ScheduleResult | null;
  slackDays: number | null;
  onTimeProbability: number;
  earliestExFactory: string | null;
  productionCostUsd: number;
  costUsd: number;
  marginPct: number;
  displaced: ReturnType<typeof displacedCommitments>;
  maxQtyByDeadline: number;
  /** In-production orders: pieces already sewn and still to sew. */
  inProduction: boolean;
  producedQty: number;
  remainingQty: number;
  /** The production deadline (ex-factory − finishing days) is on or before the production start date. */
  deadlinePassed: boolean;
}

export function evaluateFactory(order: OrderInput, f: FactoryInput, ctx: DecisionContext, metrics = orderMetrics(order, ctx)): FactoryEvaluation {
  const cats = [...new Set(order.lines.map((l) => l.category_code))];
  const caps = new Map(f.capabilities.map((c) => [c.category_code, c]));
  const missing = cats.filter((c) => !caps.has(c));
  const capable = missing.length === 0;
  const lineEff = (l: OrderLine) => caps.get(l.category_code)?.efficiency ?? f.efficiency_baseline;
  // Work already done (in-production orders): only the unsewn share of the order needs capacity, and fabric already
  // received does not need to be bought again. Quantity added later (e.g. by an amendment) is new work and new fabric.
  const total = metrics.totalQty;
  const pg = order.progress;
  const producedQty = Math.min(total, Math.max(0, Math.round(pg?.producedQty ?? 0)));
  const remainingQty = total - producedQty;
  const remainingFrac = total > 0 ? remainingQty / total : 0;
  const inHouseFrac = total > 0 ? Math.min(1, Math.max(0, pg?.materialInHouseQty ?? 0) / total) : 0;
  const fullMinutes = order.lines.reduce((a, l) => a + (l.variants.reduce((s, v) => s + Math.max(0, v.quantity), 0) * l.sam) / lineEff(l), 0);
  const baseMinutes = round(fullMinutes * remainingFrac, 0);
  const newStyle = !pg?.productionStarted && order.lines.some((l) => !f.knownStyleIds.includes(l.style_id));
  const mat = materialPlan(metrics.fabricNeeds, f.id, ctx, inHouseFrac, pg?.materialReadyDate);
  const startDate = maxIso(ctx.today, addDays(mat.readyDate, mat.fromStockOnly ? 0 : ctx.params.materialBufferDays));
  const extra = newStyle ? changeoverMinutes(baseMinutes, averageWeeklyFree(f, startDate), ctx.params.styleChangeFactor) : 0;
  const required = baseMinutes + extra;
  const deadline = addDays(order.ex_factory_date, -f.finishing_days);
  const sched = capable ? schedule(f, required, startDate, deadline) : null;
  const slack = sched?.slackDays ?? null;
  const prodDays = sched?.productionDays ?? 0;
  const prob = sched && sched.completionDate ? onTimeProbability(ctx.params.attainmentEcdf, ctx.params.handoverDelayDist, prodDays, slack ?? 0) : 0;
  const earliest = sched?.completionDate ? addDays(sched.completionDate, f.finishing_days) : null;

  // Factory-specific cost: the order's stored cost per piece with its CM labour replaced by this factory's
  // CM (SAM ÷ factory efficiency × factory cost per minute), grossed up by overhead and finance.
  const gross = (1 + ctx.overheadPct / 100) * (1 + ctx.financePct / 100);
  let costInr = 0;
  let labourInr = 0;
  for (const l of order.lines) {
    const q = l.variants.reduce((a, v) => a + Math.max(0, v.quantity), 0);
    const cm = (l.sam / lineEff(l)) * f.cost_per_minute_inr;
    costInr += q * (l.cost_per_pc_inr + (cm - l.cm_cost_inr) * gross);
    labourInr += q * cm;
  }
  const costUsd = round(costInr / ctx.fxRate, 2);

  // displaced commitments if the order is forced into the weeks before the deadline
  let displaced: FactoryEvaluation['displaced'] = [];
  if (sched && sched.shortfallMinutes > 0) {
    const preDeadline = sched.weeks.filter((w) => w.week_start < deadline);
    const share = preDeadline.length ? sched.shortfallMinutes / preDeadline.length : 0;
    const extraByWeek = new Map(preDeadline.map((w) => [w.week_start, w.free + share]));
    displaced = displacedCommitments(f.weeks, f.commitments, extraByWeek, (f.operators * f.shift_minutes * f.efficiency_baseline), order.id);
  }
  const perPcMinutes = remainingQty > 0 ? required / remainingQty : 0;
  const maxQty = sched && perPcMinutes > 0 ? producedQty + Math.floor(sched.freeMinutesToDeadline / perPcMinutes / 10) * 10 : total;

  return {
    factory_id: f.id,
    factory_code: f.code,
    factory_name: f.name,
    capable,
    missingCategories: missing,
    specialised: cats.every((c) => caps.get(c)?.is_specialised),
    efficiency: round(order.lines.reduce((a, l) => a + lineEff(l), 0) / Math.max(1, order.lines.length), 4),
    newStyle,
    baseMinutes,
    changeoverMinutes: extra,
    requiredMinutes: required,
    sah: round(required / 60, 1),
    material: mat,
    startDate,
    deadline,
    schedule: sched,
    slackDays: slack,
    onTimeProbability: prob,
    earliestExFactory: earliest,
    productionCostUsd: round(labourInr / ctx.fxRate, 2),
    costUsd,
    marginPct: metrics.valueUsd > 0 ? round(((metrics.valueUsd - costUsd) / metrics.valueUsd) * 100, 2) : 0,
    displaced,
    maxQtyByDeadline: Math.min(maxQty, metrics.totalQty),
    inProduction: !!pg?.productionStarted,
    producedQty,
    remainingQty,
    deadlinePassed: deadline <= startDate,
  };
}

export function daysBetween(a: string, b: string) {
  return diffDays(a, b);
}
