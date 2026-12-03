/**
 * On-time probability — the one predictive element in ORDERWISE, kept deliberately simple and explainable.
 *
 * Production: the plan finishes T production days before a deadline with S days of slack. If the line achieves
 * attainment a (= actual ÷ planned productivity), production takes T ÷ a days, so it is on time when a ≥ T ÷ (T + S).
 * P(a ≥ threshold) is read from the empirical attainment distribution of sewing teams in the UCI garment
 * productivity dataset (real public data; one Bangladeshi factory, 2015 — a proxy, not this company's history).
 *
 * Hand-over leg: a short scheduled leg (dispatch → port) slips by d days with probability P(d) taken from DataCo
 * (Apparel, Europe/USCA, Standard Class — a proxy for schedule-adherence variability only). A slip of d days
 * consumes d days of slack before production must finish:
 *   P(on time) = Σ_d P(d) × P(a ≥ T ÷ (T + S − max(d, 0)))
 */
import type { EcdfPoint } from './params';

/** Linear interpolation of an ECDF; 0 below x=0, 1 above 1.5. */
export function ecdfAt(points: EcdfPoint[], x: number): number {
  const pts = [{ x: 0, p: 0 }, ...points, { x: 1.5, p: 1 }].sort((a, b) => a.x - b.x);
  if (x <= pts[0].x) return 0;
  if (x >= pts[pts.length - 1].x) return 1;
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i].x) {
      const a = pts[i - 1];
      const b = pts[i];
      return a.p + ((b.p - a.p) * (x - a.x)) / (b.x - a.x);
    }
  }
  return 1;
}

export function productionOnTimeProbability(ecdf: EcdfPoint[], productionDays: number, slackDays: number): number {
  if (productionDays <= 0) return 1;
  const horizon = productionDays + slackDays;
  if (horizon <= 0) return 0;
  const threshold = productionDays / horizon;
  return clamp01(1 - ecdfAt(ecdf, threshold));
}

export function onTimeProbability(ecdf: EcdfPoint[], handover: Record<string, number>, productionDays: number, slackDays: number): number {
  const entries = Object.entries(handover).map(([d, p]) => [Number(d), p] as const);
  const total = entries.reduce((a, [, p]) => a + p, 0) || 1;
  let prob = 0;
  for (const [d, p] of entries) prob += (p / total) * productionOnTimeProbability(ecdf, productionDays, slackDays - Math.max(d, 0));
  return Math.round(clamp01(prob) * 10_000) / 10_000;
}

function clamp01(x: number) {
  return Math.max(0, Math.min(1, x));
}
