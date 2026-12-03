/**
 * Order Change Impact Simulator — applies what-if changes to an order and recomputes everything with the same
 * engines used elsewhere (orderMetrics + evaluateFactory), returning a before/after comparison and the
 * amendment payload that would apply the change.
 */
import { fabricByColour, round, splitByRatios, type VariantQty } from './consumption';
import { evaluateFactory, orderMetrics, type DecisionContext, type FactoryEvaluation, type OrderInput, type OrderLine } from './evaluate';

export interface SpecChange { sam?: number; gsm_from?: number | null; gsm_to?: number | null; trims_cost_inr?: number; wash_print_inr?: number }

export interface ChangeSet {
  totalQuantity?: number;
  exFactoryDate?: string;
  deliveryDate?: string;
  colourRatios?: Record<string, number>; // colourId → %
  sizeRatios?: Record<string, number>;   // sizeCode → %
  unitPriceUsd?: number;
  specs?: Record<string, SpecChange>;    // styleId → change
}

export interface Snapshot {
  totalQty: number;
  valueUsd: number;
  costUsd: number;
  marginPct: number;
  fabricByColour: { colour_id: string; colour_name: string; uom: string; required: number }[];
  trimsSets: number;
  trimsCostInr: number;
  sah: number;
  requiredMinutes: number;
  /** null when the production deadline has already passed (no free capacity left before it). */
  loadPct: number | null;
  deadlinePassed: boolean;
  producedQty: number;
  remainingQty: number;
  completionDate: string | null;
  slackDays: number | null;
  onTimeProbability: number;
  feasible: boolean;
  materialReadyDate: string;
  exFactoryDate: string;
  deliveryDate: string;
  displaced: FactoryEvaluation['displaced'];
}

export interface ImpactResult {
  factoryId: string;
  factoryName: string;
  before: Snapshot;
  after: Snapshot;
  changedOrder: OrderInput;
  amendmentType: 'quantity' | 'delivery' | 'colour_ratio' | 'size_ratio' | 'specification' | 'price' | 'multiple';
  changes: {
    ex_factory_date?: string;
    delivery_date?: string;
    unit_price_usd?: number;
    variants?: { style_id: string; colour_id: string; size_code: string; quantity: number; unit_price_usd: number }[];
    specs?: Record<string, unknown>[];
  };
  warnings: string[];
}

function marginals(variants: VariantQty[]) {
  const total = variants.reduce((a, v) => a + v.quantity, 0) || 1;
  const col = new Map<string, number>();
  const siz = new Map<string, number>();
  for (const v of variants) {
    col.set(v.colourId, (col.get(v.colourId) ?? 0) + v.quantity);
    siz.set(v.sizeCode, (siz.get(v.sizeCode) ?? 0) + v.quantity);
  }
  return {
    colours: [...col].map(([id, q]) => ({ id, ratioPct: (q / total) * 100 })),
    sizes: [...siz].map(([code, q]) => ({ code, ratioPct: (q / total) * 100 })),
  };
}

/** Scale each cell to a new total, preserving the matrix shape (largest remainder). */
function scaleCells(variants: VariantQty[], newTotal: number): VariantQty[] {
  const total = variants.reduce((a, v) => a + v.quantity, 0);
  if (total === 0) return variants;
  const cells = variants.map((v) => {
    const exact = (v.quantity * newTotal) / total;
    return { ...v, base: Math.floor(exact + 1e-9), frac: exact - Math.floor(exact + 1e-9) };
  });
  let rem = newTotal - cells.reduce((a, c) => a + c.base, 0);
  for (const c of [...cells].sort((a, b) => b.frac - a.frac)) {
    if (rem <= 0) break;
    c.base += 1;
    rem -= 1;
  }
  return cells.map((c) => ({ colourId: c.colourId, sizeCode: c.sizeCode, quantity: c.base }));
}

export function applyChanges(order: OrderInput, ch: ChangeSet, ctx: DecisionContext): OrderInput {
  const gross = (1 + ctx.overheadPct / 100) * (1 + ctx.financePct / 100);
  const orderTotal = order.lines.reduce((a, l) => a + l.variants.reduce((s, v) => s + v.quantity, 0), 0);
  const lines: OrderLine[] = order.lines.map((l) => {
    const lineTotal = l.variants.reduce((a, v) => a + v.quantity, 0);
    const newLineTotal = ch.totalQuantity !== undefined && orderTotal > 0 ? Math.round((ch.totalQuantity * lineTotal) / orderTotal) : lineTotal;
    let variants = l.variants;
    if (ch.colourRatios || ch.sizeRatios) {
      const m = marginals(l.variants);
      const colours = ch.colourRatios ? Object.entries(ch.colourRatios).filter(([, r]) => r > 0).map(([id, r]) => ({ id, ratioPct: r })) : m.colours;
      const sizes = ch.sizeRatios ? Object.entries(ch.sizeRatios).filter(([, r]) => r > 0).map(([code, r]) => ({ code, ratioPct: r })) : m.sizes;
      variants = splitByRatios(newLineTotal, colours, sizes);
    } else if (newLineTotal !== lineTotal) {
      variants = scaleCells(l.variants, newLineTotal);
    }
    const sc = ch.specs?.[l.style_id];
    let next: OrderLine = { ...l, variants, unit_price_usd: ch.unitPriceUsd ?? l.unit_price_usd };
    if (sc) {
      let cost = l.cost_per_pc_inr;
      let cm = l.cm_cost_inr;
      let fabric = l.fabric_per_pc;
      let sam = l.sam;
      if (sc.sam !== undefined && sc.sam > 0 && sc.sam !== l.sam) {
        const newCm = (l.cm_cost_inr * sc.sam) / l.sam;
        cost += (newCm - cm) * gross;
        cm = newCm;
        sam = sc.sam;
      }
      if (sc.gsm_to && sc.gsm_from && sc.gsm_to !== sc.gsm_from && l.fabric_uom === 'kg') {
        const newFabric = (l.fabric_per_pc * sc.gsm_to) / sc.gsm_from;
        cost += (newFabric - fabric) * l.fabric_rate_inr * gross;
        fabric = newFabric;
      }
      if (sc.trims_cost_inr !== undefined && sc.trims_cost_inr !== l.trims_cost_inr) cost += (sc.trims_cost_inr - l.trims_cost_inr) * gross;
      if (sc.wash_print_inr !== undefined && sc.wash_print_inr !== l.wash_print_inr) cost += (sc.wash_print_inr - l.wash_print_inr) * gross;
      next = {
        ...next, sam, cm_cost_inr: round(cm, 2), fabric_per_pc: round(fabric, 5), cost_per_pc_inr: round(cost, 2),
        trims_cost_inr: sc.trims_cost_inr ?? l.trims_cost_inr, wash_print_inr: sc.wash_print_inr ?? l.wash_print_inr,
      };
    }
    return next;
  });
  return {
    ...order,
    ex_factory_date: ch.exFactoryDate ?? order.ex_factory_date,
    delivery_date: ch.deliveryDate ?? (ch.exFactoryDate && ch.exFactoryDate > order.delivery_date ? ch.exFactoryDate : order.delivery_date),
    lines,
  };
}

function snapshot(order: OrderInput, ev: FactoryEvaluation, ctx: DecisionContext): Snapshot {
  const m = orderMetrics(order, ctx);
  const fab = new Map<string, { colour_id: string; colour_name: string; uom: string; required: number }>();
  for (const l of order.lines) {
    for (const [cid, req] of fabricByColour(l.variants, l.fabric_per_pc, ctx.gradingFactor, ctx.colourUplift)) {
      const k = `${cid}|${l.fabric_uom}`;
      const p = fab.get(k) ?? { colour_id: cid, colour_name: ctx.colourName(cid), uom: l.fabric_uom, required: 0 };
      p.required = round(p.required + req, 2);
      fab.set(k, p);
    }
  }
  const trimsSets = m.totalQty;
  const trimsCost = order.lines.reduce((a, l) => a + l.variants.reduce((s, v) => s + v.quantity, 0) * l.trims_cost_inr, 0);
  return {
    totalQty: m.totalQty,
    valueUsd: m.valueUsd,
    costUsd: m.costUsd,
    marginPct: m.marginPct,
    fabricByColour: [...fab.values()],
    trimsSets,
    trimsCostInr: round(trimsCost, 0),
    sah: ev.sah,
    requiredMinutes: ev.requiredMinutes,
    loadPct: ev.deadlinePassed ? null : ev.schedule?.loadPctOfFree ?? null,
    deadlinePassed: ev.deadlinePassed,
    producedQty: ev.producedQty,
    remainingQty: ev.remainingQty,
    completionDate: ev.schedule?.completionDate ?? null,
    slackDays: ev.slackDays,
    onTimeProbability: ev.onTimeProbability,
    feasible: ev.capable && (ev.slackDays ?? -1) >= 0,
    materialReadyDate: ev.material.readyDate,
    exFactoryDate: order.ex_factory_date,
    deliveryDate: order.delivery_date,
    displaced: ev.displaced,
  };
}

export function simulate(order: OrderInput, ch: ChangeSet, ctx: DecisionContext, factoryId: string): ImpactResult {
  const factory = ctx.factories.find((f) => f.id === factoryId);
  if (!factory) throw new Error('Factory not found for simulation');
  const warnings: string[] = [];
  for (const [label, r] of [['Colour', ch.colourRatios], ['Size', ch.sizeRatios]] as const) {
    if (!r) continue;
    const t = round(Object.values(r).reduce((a, b) => a + b, 0), 2);
    if (Math.abs(t - 100) > 0.01) warnings.push(`${label} ratio totals ${t}% — must be 100%`);
  }
  if (ch.totalQuantity !== undefined && ch.totalQuantity <= 0) warnings.push('Quantity must be greater than zero (use cancellation instead)');
  if (ch.exFactoryDate && ch.exFactoryDate <= ctx.today) warnings.push('New ex-factory date must be in the future');
  const changed = applyChanges(order, ch, ctx);
  const before = snapshot(order, evaluateFactory(order, factory, ctx), ctx);
  const after = snapshot(changed, evaluateFactory(changed, factory, ctx), ctx);

  const kinds: ImpactResult['amendmentType'][] = [];
  if (ch.totalQuantity !== undefined && ch.totalQuantity !== before.totalQty) kinds.push('quantity');
  if ((ch.exFactoryDate && ch.exFactoryDate !== order.ex_factory_date) || (ch.deliveryDate && ch.deliveryDate !== order.delivery_date)) kinds.push('delivery');
  if (ch.colourRatios) kinds.push('colour_ratio');
  if (ch.sizeRatios) kinds.push('size_ratio');
  if (ch.specs && Object.keys(ch.specs).length) kinds.push('specification');
  if (ch.unitPriceUsd !== undefined) kinds.push('price');
  const amendmentType = kinds.length === 1 ? kinds[0] : 'multiple';

  const variantsChanged = kinds.some((k) => k === 'quantity' || k === 'colour_ratio' || k === 'size_ratio');
  return {
    factoryId,
    factoryName: factory.name,
    before,
    after,
    changedOrder: changed,
    amendmentType,
    warnings,
    changes: {
      ...(changed.ex_factory_date !== order.ex_factory_date ? { ex_factory_date: changed.ex_factory_date } : {}),
      ...(changed.delivery_date !== order.delivery_date ? { delivery_date: changed.delivery_date } : {}),
      ...(ch.unitPriceUsd !== undefined ? { unit_price_usd: ch.unitPriceUsd } : {}),
      ...(variantsChanged || ch.unitPriceUsd !== undefined
        ? { variants: changed.lines.flatMap((l) => l.variants.filter((v) => v.quantity > 0).map((v) => ({ style_id: l.style_id, colour_id: v.colourId, size_code: v.sizeCode, quantity: v.quantity, unit_price_usd: l.unit_price_usd }))) }
        : {}),
      ...(ch.specs && Object.keys(ch.specs).length
        ? { specs: changed.lines.map((l) => ({ style_id: l.style_id, sam: l.sam, fabric_per_pc: l.fabric_per_pc, fabric_uom: l.fabric_uom, fabric_rate_inr: l.fabric_rate_inr, trims_cost_inr: l.trims_cost_inr, wash_print_inr: l.wash_print_inr, cm_cost_inr: l.cm_cost_inr, cost_per_pc_inr: l.cost_per_pc_inr, gsm: ch.specs?.[l.style_id]?.gsm_to ?? undefined })) }
        : {}),
    },
  };
}
