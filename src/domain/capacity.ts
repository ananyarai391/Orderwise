/**
 * Capacity model (deterministic).
 *   required minutes = Σ qty × SAM ÷ effective efficiency
 *   effective efficiency = factory category efficiency; a style new to the factory adds a changeover allowance:
 *     extra minutes = (1 ÷ styleChangeFactor − 1) × min(base minutes, one week of the factory's free minutes)
 *     (UCI garment data: productivity on style-change days ≈ 82 % of normal)
 *   Forward-fill: from the earliest start date, consume each week's free minutes (available − committed, from PPC)
 *   until the requirement is met. Weeks beyond the PPC horizon use nominal capacity (operators × shift × days × efficiency),
 *   flagged as "beyond PPC horizon".
 */
import { addDays, diffDays, weekStart } from './dates';
import { round } from './consumption';

export interface CapacityWeek { week_start: string; available_minutes: number; committed_minutes: number }

export interface FactoryCapacityProfile {
  id: string;
  code: string;
  name: string;
  operators: number;
  shift_minutes: number;
  working_days_per_week: number;
  efficiency_baseline: number;
  weeks: CapacityWeek[];
}

export interface ScheduleResult {
  requiredMinutes: number;
  startDate: string;
  deadline: string;
  completionDate: string | null;
  freeMinutesToDeadline: number;
  loadPctOfFree: number;
  shortfallMinutes: number;
  slackDays: number | null;
  productionDays: number | null;
  usedBeyondHorizon: boolean;
  weeks: { week_start: string; free: number; used: number; available: number; committed: number }[];
}

export function nominalWeeklyMinutes(f: FactoryCapacityProfile): number {
  return f.operators * f.shift_minutes * f.working_days_per_week;
}

export function requiredMinutes(lines: { quantity: number; sam: number }[], efficiency: number): number {
  if (efficiency <= 0) throw new Error('Efficiency must be positive');
  return round(lines.reduce((a, l) => a + (l.quantity * l.sam) / efficiency, 0), 0);
}

export function changeoverMinutes(baseMinutes: number, weeklyFree: number, styleChangeFactor: number): number {
  return round((1 / styleChangeFactor - 1) * Math.min(baseMinutes, Math.max(weeklyFree, 0)), 0);
}

/** Average free minutes per week over the next n weeks from start. */
export function averageWeeklyFree(f: FactoryCapacityProfile, from: string, n = 8): number {
  const ws = weekStart(from);
  const sel = f.weeks.filter((w) => w.week_start >= ws).slice(0, n);
  if (!sel.length) return nominalWeeklyMinutes(f) * f.efficiency_baseline;
  return sel.reduce((a, w) => a + Math.max(w.available_minutes - w.committed_minutes, 0), 0) / sel.length;
}

export function schedule(f: FactoryCapacityProfile, minutes: number, startDate: string, deadline: string, horizonWeeks = 52): ScheduleResult {
  const byWeek = new Map(f.weeks.map((w) => [w.week_start, w]));
  const lastKnown = f.weeks.map((w) => w.week_start).sort().at(-1) ?? '0000-00-00';
  let remaining = minutes;
  let freeToDeadline = 0;
  let completion: string | null = null;
  let usedBeyond = false;
  const weeks: ScheduleResult['weeks'] = [];
  let ws = weekStart(startDate);
  for (let i = 0; i < horizonWeeks; i++) {
    const known = byWeek.get(ws);
    const available = known ? known.available_minutes : nominalWeeklyMinutes(f);
    const committed = known ? known.committed_minutes : 0;
    let free = Math.max(available - committed, 0);
    // pro-rate the first week by days remaining from start, and the deadline week by days up to deadline
    const weekEnd = addDays(ws, 7);
    const effStart = startDate > ws ? startDate : ws;
    const daysInWeek = Math.max(0, diffDays(weekEnd, effStart));
    free = (free * daysInWeek) / 7;
    if (ws < deadline) {
      const daysToDeadline = Math.max(0, Math.min(diffDays(deadline, effStart), daysInWeek));
      freeToDeadline += daysInWeek > 0 ? (free * daysToDeadline) / daysInWeek : 0;
    }
    const used = Math.min(free, remaining);
    if (used > 0 && !known && ws > lastKnown) usedBeyond = true;
    weeks.push({ week_start: ws, free: round(free, 0), used: round(used, 0), available, committed });
    if (remaining > 0 && free > 0 && used >= remaining - 1e-6) {
      const frac = remaining / free;
      completion = addDays(effStart, Math.ceil(frac * daysInWeek));
      remaining = 0;
    } else {
      remaining -= used;
    }
    if (remaining <= 0 && ws >= weekStart(deadline)) break;
    ws = addDays(ws, 7);
  }
  if (minutes <= 0) completion = startDate;
  return {
    requiredMinutes: round(minutes, 0),
    startDate,
    deadline,
    completionDate: completion,
    freeMinutesToDeadline: round(freeToDeadline, 0),
    loadPctOfFree: freeToDeadline > 0 ? round((minutes / freeToDeadline) * 100, 1) : minutes > 0 ? 999 : 0,
    shortfallMinutes: round(Math.max(0, minutes - freeToDeadline), 0),
    slackDays: completion ? diffDays(deadline, completion) : null,
    productionDays: completion ? Math.max(1, diffDays(completion, startDate)) : null,
    usedBeyondHorizon: usedBeyond,
    weeks: weeks.filter((w) => w.used > 0 || w.week_start < deadline),
  };
}

export interface Commitment { sales_order_id: string | null; order_no: string; ex_factory_date: string; week_start: string; minutes: number }

/**
 * Which existing commitments would be displaced if `extraMinutes` must be absorbed in the given weeks.
 * Rule: overflow beyond free capacity in a week pushes out the commitment(s) with the LATEST ex-factory date first
 * (they have the most slack). Each displaced order is estimated to slip by displaced minutes ÷ that factory's daily capacity.
 */
export function displacedCommitments(
  weeks: CapacityWeek[],
  commitments: Commitment[],
  extraByWeek: Map<string, number>,
  dailyCapacityMinutes: number,
  excludeOrderId?: string,
): { order_no: string; sales_order_id: string | null; ex_factory_date: string; displaced_minutes: number; est_slip_days: number }[] {
  const res = new Map<string, { order_no: string; sales_order_id: string | null; ex_factory_date: string; displaced_minutes: number }>();
  for (const [ws, extra] of extraByWeek) {
    const w = weeks.find((x) => x.week_start === ws);
    if (!w) continue;
    const free = Math.max(w.available_minutes - w.committed_minutes, 0);
    let overflow = extra - free;
    if (overflow <= 0) continue;
    const inWeek = commitments
      .filter((c) => c.week_start === ws && c.sales_order_id !== excludeOrderId)
      .sort((a, b) => b.ex_factory_date.localeCompare(a.ex_factory_date));
    for (const c of inWeek) {
      if (overflow <= 0) break;
      const take = Math.min(c.minutes, overflow);
      overflow -= take;
      const key = c.sales_order_id ?? c.order_no;
      const prev = res.get(key) ?? { order_no: c.order_no, sales_order_id: c.sales_order_id, ex_factory_date: c.ex_factory_date, displaced_minutes: 0 };
      prev.displaced_minutes += take;
      res.set(key, prev);
    }
  }
  return [...res.values()].map((r) => ({
    ...r,
    displaced_minutes: round(r.displaced_minutes, 0),
    est_slip_days: dailyCapacityMinutes > 0 ? Math.ceil(r.displaced_minutes / dailyCapacityMinutes) : 0,
  }));
}
