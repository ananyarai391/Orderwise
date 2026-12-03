/**
 * Multi-factory allocation.
 * 1. Hard filters: factory must have every garment category of the order (specialisation/capability).
 * 2. Criterion scores 0–100 (higher = better), normalised across eligible factories:
 *    capacity     = free minutes to deadline vs required (100 when ≤ 70 % load, 0 when ≥ 130 %)
 *    efficiency   = category efficiency (min–max across factories)
 *    material     = 100 stock on hand · 70 arrives from open POs in time · 30 new procurement needed in time · 0 late
 *    lead_time    = slack days before deadline (0 at ≤ 0 days, 100 at ≥ 21 days)
 *    cost         = production cost (cheapest = 100, dearest = 0)
 *    commitments  = existing load in the order window (lower committed share = higher score)
 * 3. Weighted score = Σ weight × score ÷ Σ weights (weights are user adjustable).
 * 4. Recommendation: highest-scoring factory that can finish by the deadline alone. If none can, an LP split
 *    (javascript-lp-solver) minimises production cost subject to each factory's free minutes before deadline.
 * The recommendation is a PROPOSAL to PPC; final scheduling stays with PPC/Production.
 */
import solver from 'javascript-lp-solver';
import { round } from './consumption';
import { humanDate } from './dates';
import { evaluateFactory, orderMetrics, type DecisionContext, type FactoryEvaluation, type OrderInput } from './evaluate';

export type Criterion = 'capacity' | 'efficiency' | 'material' | 'lead_time' | 'cost' | 'commitments';
export type Weights = Record<Criterion, number>;
export const DEFAULT_WEIGHTS: Weights = { capacity: 25, efficiency: 15, material: 15, lead_time: 20, cost: 15, commitments: 10 };
export const CRITERION_LABELS: Record<Criterion, string> = {
  capacity: 'Capacity fit', efficiency: 'Efficiency', material: 'Material availability', lead_time: 'Lead time / slack', cost: 'Production cost', commitments: 'Existing commitments',
};

export interface FactoryScore {
  evaluation: FactoryEvaluation;
  eligible: boolean;
  feasibleAlone: boolean;
  scores: Record<Criterion, number>;
  weighted: number;
  committedSharePct: number;
  reasons: string[];
}

export interface SplitLine { factory_id: string; factory_code: string; quantity: number; minutes: number; cost_usd: number }

export interface AllocationResult {
  factories: FactoryScore[];
  recommendation: { type: 'single' | 'split' | 'none'; lines: SplitLine[]; explanation: string[] };
}

const lerp = (x: number, x0: number, x1: number) => Math.max(0, Math.min(100, ((x - x0) / (x1 - x0)) * 100));

export function scoreFactories(order: OrderInput, ctx: DecisionContext, weights: Weights = DEFAULT_WEIGHTS): AllocationResult {
  const metrics = orderMetrics(order, ctx);
  const evals = ctx.factories.map((f) => evaluateFactory(order, f, ctx, metrics));
  const eligible = evals.filter((e) => e.capable);
  const effs = eligible.map((e) => e.efficiency);
  const costs = eligible.map((e) => e.productionCostUsd);
  const minEff = Math.min(...effs), maxEff = Math.max(...effs);
  const minCost = Math.min(...costs), maxCost = Math.max(...costs);

  const factories: FactoryScore[] = evals.map((e) => {
    const f = ctx.factories.find((x) => x.id === e.factory_id)!;
    const s = e.schedule;
    const window = s?.weeks.filter((w) => w.week_start < e.deadline) ?? [];
    const avail = window.reduce((a, w) => a + w.available, 0);
    const committed = window.reduce((a, w) => a + w.committed, 0);
    const committedShare = avail > 0 ? (committed / avail) * 100 : 100;
    const lateMaterial = e.material.readyDate > e.deadline;
    const matScore = lateMaterial ? 0 : e.material.fromStockOnly ? 100 : e.material.lines.some((l) => l.source === 'new_procurement' || l.source === 'no_material_master') ? 30 : 70;
    const scores: Record<Criterion, number> = {
      capacity: s ? round(100 - lerp(s.loadPctOfFree, 70, 130), 0) : 0,
      efficiency: maxEff > minEff ? round(((e.efficiency - minEff) / (maxEff - minEff)) * 100, 0) : 100,
      material: matScore,
      lead_time: e.slackDays === null ? 0 : round(lerp(e.slackDays, 0, 21), 0),
      cost: maxCost > minCost ? round(((maxCost - e.productionCostUsd) / (maxCost - minCost)) * 100, 0) : 100,
      commitments: round(100 - lerp(committedShare, 40, 100), 0),
    };
    const wsum = Object.values(weights).reduce((a, b) => a + b, 0) || 1;
    const weighted = e.capable ? round((Object.keys(scores) as Criterion[]).reduce((a, k) => a + scores[k] * weights[k], 0) / wsum, 1) : 0;
    const feasibleAlone = e.capable && !!s?.completionDate && (e.slackDays ?? -1) >= 0;
    const reasons: string[] = [];
    if (!e.capable) reasons.push(`Not set up for ${e.missingCategories.join(', ')}`);
    else {
      reasons.push(e.deadlinePassed
        ? `${f.name}: ${e.sah.toLocaleString()} SAH still needed; production deadline ${humanDate(e.deadline)} has already passed`
        : `${f.name}: ${e.sah.toLocaleString()} SAH needed, load ${s?.loadPctOfFree ?? '—'}% of free capacity before ${humanDate(e.deadline)}`);
      if (e.inProduction) reasons.push(`In production: ${e.producedQty.toLocaleString()} pcs sewn, ${e.remainingQty.toLocaleString()} to go`);
      reasons.push(e.slackDays === null ? 'Cannot complete within planning horizon' : e.slackDays >= 0 ? `Finishes ${e.slackDays} day(s) before the production deadline` : `Misses production deadline by ${-e.slackDays} day(s)`);
      reasons.push(`Efficiency ${(e.efficiency * 100).toFixed(0)}%${e.newStyle ? `, new style (changeover +${e.changeoverMinutes.toLocaleString()} min)` : ''}`);
      reasons.push(`Material ${e.material.fromStockOnly ? 'in stock' : `ready ${humanDate(e.material.readyDate)}`}`);
      reasons.push(`Production (CM) cost USD ${e.productionCostUsd.toLocaleString()}`);
    }
    return { evaluation: e, eligible: e.capable, feasibleAlone, scores, weighted, committedSharePct: round(committedShare, 1), reasons };
  });

  const ranked = [...factories].filter((f) => f.eligible).sort((a, b) => b.weighted - a.weighted);
  const bestAlone = ranked.find((f) => f.feasibleAlone);
  if (bestAlone) {
    const e = bestAlone.evaluation;
    const runnerUp = ranked.find((f) => f !== bestAlone);
    return {
      factories,
      recommendation: {
        type: 'single',
        lines: [{ factory_id: e.factory_id, factory_code: e.factory_code, quantity: metrics.totalQty, minutes: e.requiredMinutes, cost_usd: e.productionCostUsd }],
        explanation: [
          `${e.factory_name} has the highest weighted score (${bestAlone.weighted}) among factories that can finish on time.`,
          ...bestAlone.reasons.slice(1),
          runnerUp ? `Next best: ${runnerUp.evaluation.factory_name} (${runnerUp.weighted}${runnerUp.feasibleAlone ? '' : ', cannot finish on time alone'}).` : '',
        ].filter(Boolean),
      },
    };
  }
  const split = splitOrder(order, factories.filter((f) => f.eligible).map((f) => f.evaluation), metrics.totalQty);
  if (split) {
    return {
      factories,
      recommendation: {
        type: 'split',
        lines: split,
        explanation: [
          'No single eligible factory can complete the full quantity before its production deadline.',
          `Cost-minimising split across ${split.length} factories within each factory's free minutes before deadline (linear programme).`,
          ...split.map((l) => `${l.factory_code}: ${l.quantity.toLocaleString()} pcs (${Math.round(l.minutes / 60).toLocaleString()} SAH)`),
        ],
      },
    };
  }
  return {
    factories,
    recommendation: { type: 'none', lines: [], explanation: ['Combined free capacity of all eligible factories before the deadline is insufficient. Negotiate delivery or quantity.'] },
  };
}

/** LP: minimise Σ cost_f q_f  s.t. Σ q_f = Q,  q_f × minPerPc_f ≤ free_f,  q_f ≥ 0. Rounded to 10s. */
export function splitOrder(order: OrderInput, evals: FactoryEvaluation[], totalQty: number): SplitLine[] | null {
  const usable = evals.filter((e) => e.schedule && e.schedule.freeMinutesToDeadline > 0 && e.material.readyDate <= e.deadline);
  if (!usable.length || totalQty <= 0) return null;
  const model: any = { optimize: 'cost', opType: 'min', constraints: { qty: { equal: totalQty } }, variables: {} };
  for (const e of usable) {
    const perPc = e.requiredMinutes / totalQty;
    const costPerPc = e.productionCostUsd / totalQty;
    model.constraints[`cap_${e.factory_code}`] = { max: e.schedule!.freeMinutesToDeadline };
    model.variables[e.factory_code] = { cost: costPerPc, qty: 1, [`cap_${e.factory_code}`]: perPc };
  }
  const sol = solver.Solve(model);
  if (!sol.feasible) return null;
  const lines = usable
    .map((e) => {
      const q = Math.floor(Number(sol[e.factory_code] ?? 0) / 10) * 10;
      return { e, q };
    })
    .filter((x) => x.q > 0);
  // distribute rounding remainder to the factory with most spare capacity
  const assigned = lines.reduce((a, l) => a + l.q, 0);
  let rem = totalQty - assigned;
  if (rem > 0 && lines.length) {
    const spare = (l: { e: FactoryEvaluation; q: number }) => l.e.schedule!.freeMinutesToDeadline - (l.q * l.e.requiredMinutes) / totalQty;
    lines.sort((a, b) => spare(b) - spare(a));
    lines[0].q += rem;
    rem = 0;
  }
  void order;
  return lines.map(({ e, q }) => ({
    factory_id: e.factory_id,
    factory_code: e.factory_code,
    quantity: q,
    minutes: round((e.requiredMinutes * q) / totalQty, 0),
    cost_usd: round((e.productionCostUsd * q) / totalQty, 2),
  }));
}
