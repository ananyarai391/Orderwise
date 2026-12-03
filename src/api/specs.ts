import { computeCosting, suggestComponents, type CategoryCostBasis } from '@/domain/costing';

export interface CostDefaults { efficiency: number; cpm: number; overhead: number; finance: number; commission: number; fx: number }

export function costDefaults(params: { key: string; value: any }[], fx: number): CostDefaults {
  const p = (k: string, d: number) => Number(params.find((x) => x.key === k)?.value ?? d);
  return { efficiency: p('costing.default_efficiency', 0.75), cpm: p('costing.default_cpm_inr', 5.3), overhead: p('costing.overhead_pct', 12), finance: p('costing.finance_pct', 1.5), commission: p('costing.commission_pct', 2), fx };
}

export function categoryBasis(c: any): CategoryCostBasis {
  const n = (v: any) => (v === null || v === undefined ? null : Number(v));
  return { ...c, sam_avg: Number(c.sam_avg), fabric_rate_inr: Number(c.fabric_rate_inr), wastage_pct: Number(c.wastage_pct), trims_cost_inr: Number(c.trims_cost_inr), wash_print_inr: Number(c.wash_print_inr),
    body_length_cm: n(c.body_length_cm), half_chest_cm: n(c.half_chest_cm), sleeve_length_cm: n(c.sleeve_length_cm), half_bicep_cm: n(c.half_bicep_cm), woven_m_per_pc: n(c.woven_m_per_pc), default_gsm: n(c.default_gsm) };
}

/** Order specification for a style registered directly from a buyer PO (no quotation): standard costing at default basis. */
export function deriveSpec(category: any, style: { id: string; sam?: number | null; gsm?: number | null }, priceUsd: number, d: CostDefaults, samOverride?: number) {
  const sam = samOverride ?? (style.sam ? Number(style.sam) : Number(category.sam_avg));
  const comps = suggestComponents({ category: categoryBasis(category), gsm: style.gsm ?? undefined, sam, efficiency: d.efficiency, costPerMinuteInr: d.cpm });
  const r = computeCosting({ components: comps, overheadPct: d.overhead, financePct: d.finance, commissionPct: d.commission, targetMarginPct: 15, fxRate: d.fx });
  const fab = r.lines[0];
  const cost = r.totalInr + priceUsd * (d.commission / 100) * d.fx;
  return {
    style_id: style.id, sam, gsm: style.gsm ?? null, fabric_desc: '', fabric_per_pc: Math.round(fab.qty_per_pc * (1 + fab.wastage_pct / 100) * 100000) / 100000,
    fabric_uom: category.fabric_uom, fabric_rate_inr: Number(category.fabric_rate_inr),
    trims_cost_inr: Math.round(((r.byType.trim ?? 0) + (r.byType.packing ?? 0)) * 100) / 100,
    wash_print_inr: Math.round(((r.byType.wash_print ?? 0) + (r.byType.testing ?? 0)) * 100) / 100,
    cm_cost_inr: r.byType.labour ?? 0,
    cost_per_pc_inr: Math.round(cost * 100) / 100,
    costUsd: cost / d.fx,
    suggestedFob: r.suggestedFobUsd,
  };
}
