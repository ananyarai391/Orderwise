import { humanDate } from './dates';
/**
 * Rule-based commercial risk detection for the Control Tower. Each rule is deterministic and states its trigger.
 *   MS_SLIP        projected slip of ex-factory ≥ 1 day (from milestone actuals/forecasts)
 *   MAT_LATE       material-ready milestone forecast after plan, or overdue without receipt
 *   QA_FAIL        last inspection failed and quality clearance not yet achieved
 *   CREDIT_STATUS  Finance credit status WATCH/HOLD on a buyer with open orders
 *   NO_ALLOCATION  confirmed order within 60 days of ex-factory without an allocation sent to PPC
 * Severity from slip days: ≥ 10 critical, ≥ 5 high, ≥ 1 medium. Delivery-penalty exposure =
 *   order value × buyer late-penalty % per week × ceil(slip ÷ 7).
 */
export interface RiskOrder {
  id: string;
  order_no: string;
  status: string;
  total_value_usd: number;
  ex_factory_date: string;
  days_to_ex_factory: number;
  projected_slip_days: number;
  late_penalty_pct_per_week: number;
  credit_status: string | null;
  has_allocation: boolean;
}

export interface RiskMilestone { sales_order_id: string; milestone_code: string; planned_date: string; forecast_date: string | null; actual_date: string | null; notes: string; slip_days: number }

export interface RiskSuggestion {
  sales_order_id: string;
  order_no: string;
  rule_code: string;
  category: 'material' | 'capacity' | 'production' | 'quality' | 'logistics' | 'credit' | 'other';
  title: string;
  description: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  probability: number;
  impact_days: number;
  impact_value_usd: number;
  suggested_department: string;
}

export function severityFromSlip(days: number): RiskSuggestion['severity'] {
  return days >= 10 ? 'critical' : days >= 5 ? 'high' : days >= 1 ? 'medium' : 'low';
}

export function penaltyExposure(valueUsd: number, penaltyPctPerWeek: number, slipDays: number): number {
  if (slipDays <= 0) return 0;
  return Math.round(valueUsd * (penaltyPctPerWeek / 100) * Math.ceil(slipDays / 7));
}

const ACTIVE = new Set(['confirmed', 'in_production', 'on_hold', 'pending_approval']);

export function detectRisks(orders: RiskOrder[], milestones: RiskMilestone[], today: string): RiskSuggestion[] {
  const out: RiskSuggestion[] = [];
  for (const o of orders) {
    if (!ACTIVE.has(o.status)) continue;
    const ms = milestones.filter((m) => m.sales_order_id === o.id);
    if (o.projected_slip_days >= 1) {
      const worst = ms.filter((m) => !m.actual_date).sort((a, b) => b.slip_days - a.slip_days)[0];
      out.push({
        sales_order_id: o.id, order_no: o.order_no, rule_code: 'MS_SLIP', category: 'production',
        title: `Ex-factory projected ${o.projected_slip_days} day(s) late`,
        description: `Projected ex-factory slips ${o.projected_slip_days} day(s) beyond ${humanDate(o.ex_factory_date)}${worst ? `; driver: ${worst.milestone_code.replace(/_/g, ' ')} (${worst.slip_days} d)` : ''}.`,
        severity: severityFromSlip(o.projected_slip_days), probability: 0.8, impact_days: o.projected_slip_days,
        impact_value_usd: penaltyExposure(o.total_value_usd, o.late_penalty_pct_per_week, o.projected_slip_days),
        suggested_department: worst?.milestone_code === 'material_ready' ? 'PROC' : worst?.milestone_code?.startsWith('quality') ? 'QA' : 'PPC',
      });
    }
    const mat = ms.find((m) => m.milestone_code === 'material_ready');
    if (mat && !mat.actual_date && ((mat.forecast_date && mat.forecast_date > mat.planned_date) || mat.planned_date < today)) {
      const slip = mat.slip_days;
      out.push({
        sales_order_id: o.id, order_no: o.order_no, rule_code: 'MAT_LATE', category: 'material',
        title: 'Material in-house date at risk',
        description: `Material ready planned ${humanDate(mat.planned_date)}${mat.forecast_date ? `, forecast ${humanDate(mat.forecast_date)}` : ', not yet received'}. ${mat.notes ?? ''}`.trim(),
        severity: severityFromSlip(slip), probability: 0.7, impact_days: slip,
        impact_value_usd: penaltyExposure(o.total_value_usd, o.late_penalty_pct_per_week, slip), suggested_department: 'PROC',
      });
    }
    const qa = ms.find((m) => m.milestone_code === 'quality_clearance');
    if (qa && !qa.actual_date && (qa.notes ?? '').startsWith('Inspection failed')) {
      out.push({
        sales_order_id: o.id, order_no: o.order_no, rule_code: 'QA_FAIL', category: 'quality',
        title: 'Final inspection failed', description: qa.notes, severity: 'high', probability: 0.9, impact_days: Math.max(qa.slip_days, 3),
        impact_value_usd: penaltyExposure(o.total_value_usd, o.late_penalty_pct_per_week, Math.max(qa.slip_days, 3)), suggested_department: 'QA',
      });
    }
    if (o.credit_status === 'hold' || o.credit_status === 'watch') {
      out.push({
        sales_order_id: o.id, order_no: o.order_no, rule_code: 'CREDIT_STATUS', category: 'credit',
        title: `Buyer credit status ${o.credit_status.toUpperCase()}`, description: 'Finance credit status may block shipment release or documents.',
        severity: o.credit_status === 'hold' ? 'high' : 'medium', probability: o.credit_status === 'hold' ? 0.6 : 0.3, impact_days: 0, impact_value_usd: Math.round(o.total_value_usd),
        suggested_department: 'FIN',
      });
    }
    if (!o.has_allocation && o.status !== 'pending_approval' && o.days_to_ex_factory <= 60) {
      out.push({
        sales_order_id: o.id, order_no: o.order_no, rule_code: 'NO_ALLOCATION', category: 'capacity',
        title: 'No factory allocation sent to PPC', description: `Ex-factory in ${o.days_to_ex_factory} days but no allocation proposal has been sent to PPC.`,
        severity: o.days_to_ex_factory <= 30 ? 'high' : 'medium', probability: 0.5, impact_days: 0, impact_value_usd: 0, suggested_department: 'PPC',
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Why does an order have its risk level? Mirrors v_order_summary.risk_level in 0006_views.sql:
//   critical: projected slip ≥ 10 d or an open critical risk · high: ≥ 5 d or open high risk
//   medium: ≥ 1 d or open medium risk · low: any other open risk · none otherwise
// ---------------------------------------------------------------------------------------------
export interface ExplainMilestone {
  milestone_code: string; milestone_name: string; owner_dept: string; seq: number; planned_date: string;
  forecast_date: string | null; actual_date: string | null; notes: string | null; slip_days: number; status: string;
}
export interface ExplainRisk { risk_no: string; title: string; description: string | null; severity: string; status: string; category: string }
export interface ExplainOrder { status: string; risk_level: string; projected_slip_days: number; ex_factory_date: string; projected_ex_factory: string; total_value_usd: number }

export interface RiskExplanation {
  level: string;
  /** One line for tables: where and why. */
  headline: string;
  /** Every rule that contributes to the level, strongest first. */
  reasons: { severity: 'critical' | 'high' | 'medium' | 'low'; text: string }[];
  /** Milestones causing the slip (open and late, or the last completed one if it carries the slip). */
  drivers: (ExplainMilestone & { carried: boolean })[];
  penaltyUsd: number;
}

const RANK = { low: 1, medium: 2, high: 3, critical: 4 } as const;

export function explainRiskLevel(o: ExplainOrder, milestones: ExplainMilestone[], risks: ExplainRisk[], penaltyPctPerWeek: number): RiskExplanation {
  const slip = Math.max(0, Number(o.projected_slip_days) || 0);
  const open = risks.filter((r) => r.status !== 'closed');
  const ms = [...milestones].sort((a, b) => a.seq - b.seq);
  const openLate = ms.filter((m) => !m.actual_date && m.status !== 'cancelled' && m.slip_days > 0);
  const lastDone = [...ms].reverse().find((m) => m.actual_date);
  const drivers: RiskExplanation['drivers'] = openLate.map((m) => ({ ...m, carried: false }));
  if (lastDone && lastDone.slip_days > 0 && lastDone.slip_days >= Math.max(0, ...openLate.map((m) => m.slip_days))) drivers.push({ ...lastDone, carried: true });
  drivers.sort((a, b) => b.slip_days - a.slip_days || a.seq - b.seq);

  const reasons: RiskExplanation['reasons'] = [];
  if (!['cancelled', 'closed', 'shipped', 'draft'].includes(o.status) && slip > 0) {
    const sev = slip >= 10 ? 'critical' : slip >= 5 ? 'high' : 'medium';
    const d = drivers[0];
    reasons.push({
      severity: sev,
      text: `Ex-factory projected ${slip} day(s) late (${humanDate(o.ex_factory_date)} → ${humanDate(o.projected_ex_factory)}); threshold for ${sev} is ${sev === 'critical' ? '≥ 10' : sev === 'high' ? '≥ 5' : '≥ 1'} days` +
        (d ? `. Driver: ${d.milestone_name} (${d.owner_dept}) ${d.carried ? `completed ${d.slip_days} d late` : `${d.slip_days} d behind plan`}${d.notes ? ` — ${d.notes}` : ''}` : ''),
    });
  }
  for (const r of [...open].sort((a, b) => RANK[b.severity as keyof typeof RANK] - RANK[a.severity as keyof typeof RANK])) {
    reasons.push({ severity: r.severity as keyof typeof RANK, text: `Open ${r.severity} risk ${r.risk_no}: ${r.title}${r.description ? ` — ${r.description}` : ''}` });
  }
  reasons.sort((a, b) => RANK[b.severity] - RANK[a.severity]);

  let headline = 'On track';
  const d = drivers[0];
  if (d) {
    const how = d.carried ? `finished ${d.slip_days} d late` : d.forecast_date ? `forecast +${d.slip_days} d` : `overdue ${d.slip_days} d`;
    headline = `${d.milestone_name} ${how}${d.notes ? ` · ${d.notes}` : ''}`;
  }
  else if (open.length) headline = open.sort((a, b) => RANK[b.severity as keyof typeof RANK] - RANK[a.severity as keyof typeof RANK])[0].title;
  if (d && open.length) headline += ` · ${open.length} open risk${open.length > 1 ? 's' : ''}`;

  return { level: o.risk_level, headline, reasons, drivers, penaltyUsd: penaltyExposure(Number(o.total_value_usd), penaltyPctPerWeek, slip) };
}
