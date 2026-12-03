/**
 * Fabric consumption.
 *
 * Knit (kg per piece) — geometric panel method using the input set of the Online Clothing Study
 * T-shirt consumption calculator (body length, half chest, sleeve length, half bicep, GSM, wastage):
 *   body panels  = 2 × (bodyLength + 4) × (halfChest + 4)          [cm², +4 cm seam/hem allowance]
 *   sleeves      = 2 × (sleeveLength + 3) × (2 × halfBicep + 4)    [cm²]
 *   kg/pc        = (body + sleeves) / 10 000 × GSM / 1000 × (1 + wastage%)
 * Allowances are ORDERWISE assumptions (documented in CALCULATIONS.md); results should be checked against marker plans.
 *
 * Woven (metres per piece) = base metres per piece (category assumption) × (1 + wastage%).
 * Size grading: base consumption × size grading factor (sizes.grading_factor).
 * Colour: dark/special shades add a dye-loss uplift (colours.fabric_uplift_pct).
 */
export interface KnitGeometry {
  bodyLengthCm: number;
  halfChestCm: number;
  sleeveLengthCm: number;
  halfBicepCm: number;
  gsm: number;
}

export const KNIT_ALLOWANCE = { bodyLengthCm: 4, halfChestCm: 4, sleeveLengthCm: 3, sleeveWidthCm: 4 };

export function knitAreaCm2(g: KnitGeometry): number {
  const body = 2 * (g.bodyLengthCm + KNIT_ALLOWANCE.bodyLengthCm) * (g.halfChestCm + KNIT_ALLOWANCE.halfChestCm);
  const sleeves = g.sleeveLengthCm > 0 ? 2 * (g.sleeveLengthCm + KNIT_ALLOWANCE.sleeveLengthCm) * (2 * g.halfBicepCm + KNIT_ALLOWANCE.sleeveWidthCm) : 0;
  return body + sleeves;
}

export function knitKgPerPiece(g: KnitGeometry, wastagePct: number): number {
  if (g.gsm <= 0) throw new Error('GSM must be positive');
  const kg = (knitAreaCm2(g) / 10_000) * (g.gsm / 1000);
  return round(kg * (1 + wastagePct / 100), 5);
}

export function wovenMetresPerPiece(baseMetres: number, wastagePct: number): number {
  return round(baseMetres * (1 + wastagePct / 100), 5);
}

export interface VariantQty {
  colourId: string;
  sizeCode: string;
  quantity: number;
}

/** Fabric requirement per colour for a set of variants (base consumption already includes wastage). */
export function fabricByColour(
  variants: VariantQty[],
  basePerPiece: number,
  gradingFactor: (sizeCode: string) => number,
  colourUpliftPct: (colourId: string) => number,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const v of variants) {
    if (v.quantity <= 0) continue;
    const need = v.quantity * basePerPiece * gradingFactor(v.sizeCode) * (1 + colourUpliftPct(v.colourId) / 100);
    out.set(v.colourId, round((out.get(v.colourId) ?? 0) + need, 3));
  }
  return out;
}

/** Split a total quantity across colour × size ratios with the largest-remainder method (same as SQL convert). */
export function splitByRatios(
  total: number,
  colours: { id: string; ratioPct: number }[],
  sizes: { code: string; ratioPct: number }[],
): VariantQty[] {
  const cells = colours.flatMap((c) =>
    sizes.map((s) => {
      const exact = (total * c.ratioPct * s.ratioPct) / 10_000;
      return { colourId: c.id, sizeCode: s.code, exact, base: Math.floor(exact + 1e-9), frac: exact - Math.floor(exact + 1e-9) };
    }),
  );
  let remainder = total - cells.reduce((a, c) => a + c.base, 0);
  const order = [...cells].sort((a, b) => b.frac - a.frac || a.colourId.localeCompare(b.colourId) || a.sizeCode.localeCompare(b.sizeCode));
  for (const c of order) {
    if (remainder <= 0) break;
    c.base += 1;
    remainder -= 1;
  }
  return cells.map((c) => ({ colourId: c.colourId, sizeCode: c.sizeCode, quantity: c.base }));
}

export function ratioTotal(items: { ratioPct: number }[]): number {
  return round(items.reduce((a, b) => a + b.ratioPct, 0), 2);
}

export function round(x: number, d = 2): number {
  const f = 10 ** d;
  return Math.round(x * f) / f;
}
