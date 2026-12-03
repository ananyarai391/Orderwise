/**
 * Garment FOB costing. Mirrors save_costing_sheet() / quote_margin() in supabase/migrations/0005_functions.sql.
 *
 *   component amount (INR/pc) = qty_per_pc × rate × (1 + wastage%)
 *   direct cost              = Σ component amounts                      (fabric, trims, CM labour, wash/print, testing, packing, freight)
 *   total cost (ex-commission)= direct × (1 + overhead%) × (1 + finance%)
 *   cost USD                 = total cost INR ÷ FX (INR per USD)
 *   suggested FOB            = cost USD ÷ (1 − (target margin% + commission%)), rounded up to 0.05
 *   quote margin%            = (FOB − cost USD − FOB × commission%) ÷ FOB
 *   CM labour                = SAM ÷ efficiency  minutes × cost per minute (INR)
 */
import { knitKgPerPiece, wovenMetresPerPiece, round, type KnitGeometry } from './consumption';

export type ComponentType = 'fabric' | 'trim' | 'labour' | 'wash_print' | 'testing' | 'packing' | 'freight' | 'other';

export interface CostComponent {
  component_type: ComponentType;
  description: string;
  uom: string;
  qty_per_pc: number;
  rate_inr: number;
  wastage_pct: number;
  basis?: string;
}

export interface CostingInputs {
  components: CostComponent[];
  overheadPct: number;
  financePct: number;
  commissionPct: number;
  targetMarginPct: number;
  fxRate: number;
}

export interface CostingResult {
  lines: (CostComponent & { amount_inr: number })[];
  directInr: number;
  overheadInr: number;
  financeInr: number;
  totalInr: number;
  totalUsd: number;
  suggestedFobUsd: number;
  byType: Record<string, number>;
}

export function componentAmount(c: Pick<CostComponent, 'qty_per_pc' | 'rate_inr' | 'wastage_pct'>): number {
  return round(c.qty_per_pc * c.rate_inr * (1 + (c.wastage_pct || 0) / 100), 4);
}

export function computeCosting(i: CostingInputs): CostingResult {
  if (i.fxRate <= 0) throw new Error('FX rate must be positive');
  if (i.targetMarginPct + i.commissionPct >= 100) throw new Error('Margin + commission must be below 100%');
  const lines = i.components.map((c) => ({ ...c, amount_inr: componentAmount(c) }));
  const directInr = lines.reduce((a, l) => a + l.amount_inr, 0);
  const overheadInr = directInr * (i.overheadPct / 100);
  const financeInr = (directInr + overheadInr) * (i.financePct / 100);
  const totalInr = directInr * (1 + i.overheadPct / 100) * (1 + i.financePct / 100);
  const totalUsd = totalInr / i.fxRate;
  const suggestedFobUsd = Math.ceil((totalUsd / (1 - (i.targetMarginPct + i.commissionPct) / 100)) * 20) / 20;
  const byType: Record<string, number> = {};
  for (const l of lines) byType[l.component_type] = round((byType[l.component_type] ?? 0) + l.amount_inr, 2);
  return {
    lines,
    directInr: round(directInr, 2),
    overheadInr: round(overheadInr, 2),
    financeInr: round(financeInr, 2),
    totalInr: round(totalInr, 2),
    totalUsd: round(totalUsd, 4),
    suggestedFobUsd,
    byType,
  };
}

export function quoteMarginPct(fobUsd: number, costUsd: number, commissionPct: number): number {
  if (fobUsd <= 0) throw new Error('FOB must be positive');
  return round(((fobUsd - costUsd - (fobUsd * commissionPct) / 100) / fobUsd) * 100, 2);
}

/** FOB needed to reach a target margin, given cost and commission. */
export function fobForMargin(costUsd: number, marginPct: number, commissionPct: number): number {
  return Math.ceil((costUsd / (1 - (marginPct + commissionPct) / 100)) * 100) / 100;
}

export interface CategoryCostBasis {
  code: string;
  fabric_type: 'knit' | 'woven';
  fabric_uom: 'kg' | 'm';
  fabric_rate_inr: number;
  wastage_pct: number;
  trims_cost_inr: number;
  wash_print_inr: number;
  default_gsm: number | null;
  body_length_cm: number | null;
  half_chest_cm: number | null;
  sleeve_length_cm: number | null;
  half_bicep_cm: number | null;
  woven_m_per_pc: number | null;
  sam_avg: number;
}

export interface SuggestInputs {
  category: CategoryCostBasis;
  gsm?: number | null;
  sam?: number | null;
  geometry?: Partial<KnitGeometry>;
  efficiency: number;
  costPerMinuteInr: number;
  testingInr?: number;
  packingInr?: number;
  freightInr?: number;
}

/** Fabric consumption (kg or m per piece, before wastage) for a category, with optional style overrides. */
export function baseFabricPerPiece(cat: CategoryCostBasis, gsm?: number | null, geometry?: Partial<KnitGeometry>): number {
  if (cat.fabric_type === 'knit') {
    const g: KnitGeometry = {
      bodyLengthCm: geometry?.bodyLengthCm ?? cat.body_length_cm ?? 70,
      halfChestCm: geometry?.halfChestCm ?? cat.half_chest_cm ?? 52,
      sleeveLengthCm: geometry?.sleeveLengthCm ?? cat.sleeve_length_cm ?? 20,
      halfBicepCm: geometry?.halfBicepCm ?? cat.half_bicep_cm ?? 18,
      gsm: gsm ?? cat.default_gsm ?? 180,
    };
    return knitKgPerPiece(g, 0);
  }
  return wovenMetresPerPiece(cat.woven_m_per_pc ?? 1.5, 0);
}

/** Default costing components for a category — every number shows its basis so the merchandiser can edit it. */
export function suggestComponents(s: SuggestInputs): CostComponent[] {
  const cat = s.category;
  const sam = s.sam ?? cat.sam_avg;
  const fabricQty = baseFabricPerPiece(cat, s.gsm, s.geometry);
  const comps: CostComponent[] = [
    {
      component_type: 'fabric',
      description: cat.fabric_type === 'knit' ? `Knit fabric ${s.gsm ?? cat.default_gsm ?? ''} GSM` : 'Woven fabric',
      uom: cat.fabric_uom,
      qty_per_pc: round(fabricQty, 5),
      rate_inr: cat.fabric_rate_inr,
      wastage_pct: cat.wastage_pct,
      basis: cat.fabric_type === 'knit' ? 'Panel-area method (body + sleeves) × GSM' : 'Category metres/pc assumption',
    },
    { component_type: 'trim', description: 'Trims & accessories (labels, thread, buttons/zips, tags)', uom: 'set', qty_per_pc: 1, rate_inr: cat.trims_cost_inr, wastage_pct: 3, basis: 'Category trims allowance' },
    {
      component_type: 'labour',
      description: `CM labour: ${sam} SAM ÷ ${(s.efficiency * 100).toFixed(0)}% efficiency`,
      uom: 'min',
      qty_per_pc: round(sam / s.efficiency, 4),
      rate_inr: s.costPerMinuteInr,
      wastage_pct: 0,
      basis: 'SAM ÷ efficiency × factory cost per minute',
    },
  ];
  if (cat.wash_print_inr > 0) comps.push({ component_type: 'wash_print', description: 'Wash / print / embellishment', uom: 'pc', qty_per_pc: 1, rate_inr: cat.wash_print_inr, wastage_pct: 0, basis: 'Category allowance' });
  comps.push({ component_type: 'testing', description: 'Buyer lab testing (amortised)', uom: 'pc', qty_per_pc: 1, rate_inr: s.testingInr ?? 2.5, wastage_pct: 0, basis: 'Assumption' });
  comps.push({ component_type: 'packing', description: 'Poly bag, carton, hanger', uom: 'pc', qty_per_pc: 1, rate_inr: s.packingInr ?? 9, wastage_pct: 2, basis: 'Assumption' });
  comps.push({ component_type: 'freight', description: 'Inland freight to port & clearing (FOB)', uom: 'pc', qty_per_pc: 1, rate_inr: s.freightInr ?? 4, wastage_pct: 0, basis: 'Assumption' });
  return comps;
}

/** Per-piece order cost (INR) from an order spec — used by orders, simulator and allocation. */
export function specCostPerPiece(spec: {
  fabric_per_pc: number;
  fabric_rate_inr: number;
  trims_cost_inr: number;
  wash_print_inr: number;
  sam: number;
}, efficiency: number, costPerMinuteInr: number, overheadPct: number, financePct: number, otherInr = 15.5): number {
  const direct = spec.fabric_per_pc * spec.fabric_rate_inr + spec.trims_cost_inr + spec.wash_print_inr + (spec.sam / efficiency) * costPerMinuteInr + otherInr;
  return round(direct * (1 + overheadPct / 100) * (1 + financePct / 100), 2);
}
