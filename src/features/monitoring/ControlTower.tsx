import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { useAction, useRows } from '@/app/hooks';
import { useSession } from '@/app/session';
import { DataTable } from '@/components/DataTable';
import { Bar, Drawer, Field, Kpi, KpiStrip, Modal, PageHeader, Panel, Pill, StatusPill, Empty } from '@/components/ui';
import { SourceStamp } from '@/components/SourceStamp';
import { ScanSearch } from 'lucide-react';
import { fmt } from '@/lib/format';
import { detectRisks, explainRiskLevel, type RiskSuggestion } from '@/domain/risk';
import { diffDays, todayIso } from '@/domain/dates';
import { EscalationThread, RaiseEscalationModal, StatusStepper } from './Escalations';

const ACTIVE = ['pending_approval', 'confirmed', 'in_production', 'on_hold'];
const DOT: Record<string, string> = { done: 'bg-ok', in_progress: 'bg-info', delayed: 'bg-bad', pending: 'bg-mute-200', cancelled: 'bg-mute-300' };

const PROD_CODES = ['production_start', 'production', 'quality_clearance', 'packing', 'dispatch_ready'];
const DEPT_NAME: Record<string, string> = { SALES: 'Sales', PROC: 'Procurement', PPC: 'PPC', PROD: 'Production', QA: 'Quality', WHL: 'Logistics' };

export function MilestoneTimeline({ orderId }: { orderId: string }) {
  const { can } = useSession();
  const canUpdate = (m: any) => can('milestones.edit') || (can('milestones.production') && PROD_CODES.includes(m.milestone_code));
  const { run, busy } = useAction();
  const { rows: ms } = useRows<any>('v_milestones', { filters: [['sales_order_id', 'eq', orderId]], order: [['seq', 'asc']] });
  const { rows: [o] } = useRows<any>('v_order_summary', { filters: [['id', 'eq', orderId]] });
  const [edit, setEdit] = useState<any | null>(null);
  if (!ms.length || !o) return <Empty>No milestones planned yet — milestones are created when the order is submitted.</Empty>;
  const start = o.order_date;
  const end = [o.delivery_date, o.projected_ex_factory, ...ms.map((m) => m.actual_date ?? m.forecast_date ?? m.planned_date)].filter(Boolean).sort().at(-1);
  const span = Math.max(1, diffDays(end, start));
  const pos = (d: string) => `${Math.max(0, Math.min(100, (diffDays(d, start) / span) * 100))}%`;
  const today = todayIso();
  return (
    <Panel title="Planned vs actual" note={`Projected ex-factory ${fmt.date(o.projected_ex_factory)}${o.projected_slip_days > 0 ? ` (+${o.projected_slip_days} d)` : ''}. Slip = actual/forecast − planned (overdue items count to today). Projection carries the latest slip forward.`} bodyClass="p-0 overflow-x-auto">
      <table className="tbl">
        <thead><tr><th>Milestone</th><th>Owner</th><th>Planned</th><th>Forecast</th><th>Actual</th><th className="text-right">Slip</th><th className="w-[110px]">Progress</th><th className="min-w-[260px]">Timeline</th><th>Source</th><th /></tr></thead>
        <tbody>{ms.map((m) => (
          <tr key={m.id}>
            <td><div className="flex items-center gap-2"><span className={clsx('h-2.5 w-2.5 rounded-full', DOT[m.status])} />{m.milestone_name}</div>{m.notes && <div className="text-[11.5px] text-mute">{m.notes}</div>}</td>
            <td className="text-[12px]">{m.owner_dept}</td>
            <td className="num">{fmt.date(m.planned_date)}</td>
            <td className="num">{fmt.date(m.forecast_date)}</td>
            <td className="num">{fmt.date(m.actual_date)}</td>
            <td className={clsx('num text-right', m.slip_days > 0 ? 'text-bad' : m.slip_days < 0 ? 'text-ok' : '')}>{m.status === 'cancelled' ? '—' : fmt.days(m.slip_days)}</td>
            <td><div className="flex items-center gap-1.5"><Bar value={Number(m.progress_pct)} tone={m.status === 'delayed' ? 'bad' : m.status === 'done' ? 'ok' : 'accent'} /><span className="num w-8 text-right text-[11px]">{Number(m.progress_pct).toFixed(0)}</span></div></td>
            <td>
              <div className="relative h-4">
                <div className="absolute inset-x-0 top-1/2 h-px bg-mute-200" />
                <div className="absolute top-0 h-4 w-px bg-accent/60" style={{ left: pos(today) }} title="Today" />
                <span className="absolute top-0.5 h-3 w-3 -translate-x-1/2 rounded-full border-2 border-ink-600 bg-surface" style={{ left: pos(m.planned_date) }} title={`Planned ${m.planned_date}`} />
                {(m.actual_date || m.forecast_date) && <span className={clsx('absolute top-0.5 h-3 w-3 -translate-x-1/2 rounded-full', m.actual_date ? (m.slip_days > 0 ? 'bg-bad' : 'bg-ok') : 'bg-warn')} style={{ left: pos(m.actual_date ?? m.forecast_date) }} title={m.actual_date ? `Actual ${m.actual_date}` : `Forecast ${m.forecast_date}`} />}
              </div>
            </td>
            <td className="text-[11.5px] text-mute">{m.source === 'integration' ? `${DEPT_NAME[m.owner_dept] ?? m.owner_dept} update` : m.source === 'manual' ? 'Manual' : 'Planned'}</td>
            <td>{canUpdate(m) && m.status !== 'cancelled' && <button className="btn-ghost btn-sm" onClick={() => setEdit({ ...m })}>Update</button>}</td>
          </tr>
        ))}</tbody>
      </table>
      <div className="flex flex-wrap gap-4 border-t border-mute-100 px-4 py-2 text-[11.5px] text-mute">
        <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full border-2 border-ink-600 align-middle" />planned</span>
        <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full bg-ok align-middle" />actual on time</span>
        <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full bg-bad align-middle" />actual late</span>
        <span><span className="mr-1 inline-block h-2.5 w-2.5 rounded-full bg-warn align-middle" />forecast</span>
        <span><span className="mr-1 inline-block h-3 w-px bg-accent align-middle" />today</span>
      </div>
      <Modal open={!!edit} title={`Update ${edit?.milestone_name}`} onClose={() => setEdit(null)}
        footer={<><button className="btn-secondary" onClick={() => setEdit(null)}>Cancel</button><button className="btn-primary" disabled={busy || (edit?.actual_date && edit.actual_date > today)} onClick={async () => {
          if (await run('update_milestone', { id: edit.id, actual_date: edit.actual_date ?? '', forecast_date: edit.forecast_date ?? '', progress_pct: Number(edit.progress_pct), notes: edit.notes }, 'Milestone updated')) setEdit(null);
        }}>Save</button></>}>
        {edit && <div className="grid grid-cols-2 gap-3">
          <p className="col-span-2 text-[12.5px] text-mute">{can('milestones.edit') ? 'Record progress you hold directly. Departmental progress also arrives automatically from the owning module.' : 'Submit the revised completion estimate and progress for this production milestone.'}</p>
          <Field label="Actual date" error={edit.actual_date && edit.actual_date > today ? 'Actual date cannot be in the future' : undefined} hint={!can('milestones.edit') && !['production_start', 'production'].includes(edit.milestone_code) ? 'Recorded by the owning department' : undefined}><input className="input num" type="date" disabled={!can('milestones.edit') && !['production_start', 'production'].includes(edit.milestone_code)} value={edit.actual_date ?? ''} onChange={(e) => setEdit({ ...edit, actual_date: e.target.value || null })} /></Field>
          <Field label="Forecast date"><input className="input num" type="date" value={edit.forecast_date ?? ''} onChange={(e) => setEdit({ ...edit, forecast_date: e.target.value || null })} /></Field>
          <Field label="Progress %"><input className="input num" type="number" min={0} max={100} value={edit.progress_pct} onChange={(e) => setEdit({ ...edit, progress_pct: Math.max(0, Math.min(100, Number(e.target.value))) })} /></Field>
          <Field label="Notes" className="col-span-2"><input className="input" value={edit.notes ?? ''} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></Field>
        </div>}
      </Modal>
    </Panel>
  );
}

const SEV_TONE: Record<string, string> = { critical: 'border-bad/40 bg-bad-100/60', high: 'border-bad/30 bg-bad-100/40', medium: 'border-warn/40 bg-warn-100/50', low: 'border-mute-200 bg-canvas' };
const DEPT_OF: Record<string, string> = { SALES: 'PPC', PROC: 'PROC', PPC: 'PPC', PROD: 'PROD', QA: 'QA', WHL: 'WHL' };

/** Everything a manager needs to see where and why an order is at risk, without leaving the Control Tower. */
function OrderRiskDrawer({ order, milestones, risks, escalations, penaltyPct, onClose }: { order: any; milestones: any[]; risks: any[]; escalations: any[]; penaltyPct: number; onClose: () => void }) {
  const nav = useNavigate();
  const { can } = useSession();
  const money = can('orders.view_commercial');
  const [esc, setEsc] = useState<any | null>(null);
  const ex = explainRiskLevel(order, milestones.map((m) => ({ ...m, slip_days: Number(m.slip_days) })), risks, penaltyPct);
  const openRisks = risks.filter((r) => r.status !== 'closed');
  const openEsc = escalations.filter((e) => e.status !== 'resolved');
  const d = ex.drivers[0];
  const escDept = d ? DEPT_OF[d.owner_dept] ?? 'PPC' : 'PPC';
  return (
    <Drawer open title={<span className="flex flex-wrap items-center gap-2"><span className="num">{order.order_no}</span><StatusPill status={order.risk_level} label={`${order.risk_level} risk`} /><StatusPill status={order.status} /></span>}
      subtitle={<>{order.buyer_name} · {order.categories} · {fmt.num(order.total_qty)} pcs · {order.factory_name ?? 'no factory allocated'}</>}
      onClose={onClose}
      actions={<Link className="btn-secondary btn-sm no-underline" to={`/orders/${order.id}`}>Open order</Link>}>
      <div className="mb-4 grid grid-cols-2 gap-px overflow-hidden rounded-md border border-mute-200 bg-mute-200 sm:grid-cols-4">
        {([
          ['Ex-factory (plan)', fmt.date(order.ex_factory_date), ''],
          ['Projected', fmt.date(order.projected_ex_factory), order.projected_slip_days > 0 ? 'text-bad' : 'text-ok'],
          ['Slip', fmt.days(order.projected_slip_days), order.projected_slip_days > 0 ? 'text-bad' : ''],
          money ? ['Penalty exposure', fmt.usd(ex.penaltyUsd), ex.penaltyUsd ? 'text-bad' : ''] : ['Factory', order.factory_code ?? '—', ''],
        ] as const).map(([l, v, c]) => <div key={l} className="bg-surface px-3 py-2"><div className="text-[10.5px] font-medium uppercase tracking-wide text-mute">{l}</div><div className={clsx('num mt-0.5 text-[15px] font-medium', c)}>{v}</div></div>)}
      </div>

      <section className="mb-4">
        <h3 className="mb-1.5">Why {order.risk_level === 'none' ? 'no risk' : `${order.risk_level} risk`}</h3>
        {ex.reasons.length ? <ul className="space-y-1.5">{ex.reasons.map((r, i) => (
          <li key={i} className={clsx('rounded border px-3 py-2 text-[13px]', SEV_TONE[r.severity])}><StatusPill status={r.severity} /> <span className="ml-1">{r.text}</span></li>
        ))}</ul> : <p className="text-[13px] text-ok">All milestones on or ahead of plan and no open risks.</p>}
        <p className="mt-1.5 text-[11.5px] text-mute">Rule: projected slip ≥ 10 d or an open critical risk → critical · ≥ 5 d or high risk → high · ≥ 1 d or medium risk → medium. Penalty = order value × {penaltyPct}%/week × weeks late.</p>
      </section>

      <section className="mb-4">
        <h3 className="mb-1.5">Where — milestones behind plan</h3>
        {ex.drivers.length ? (
          <div className="overflow-x-auto rounded border border-mute-200">
            <table className="tbl"><thead><tr><th>Milestone</th><th>Owner</th><th>Planned</th><th>Forecast / actual</th><th className="text-right">Slip</th><th>Note</th></tr></thead>
              <tbody>{ex.drivers.map((m) => (
                <tr key={m.milestone_code}>
                  <td className="font-medium">{m.milestone_name}{m.carried && <div className="text-[11px] font-normal text-mute">completed late — slip carried forward</div>}</td>
                  <td>{m.owner_dept}</td>
                  <td className="num">{fmt.date(m.planned_date)}</td>
                  <td className="num">{m.actual_date ? `done ${fmt.date(m.actual_date)}` : m.forecast_date ? fmt.date(m.forecast_date) : 'overdue'}</td>
                  <td className="num text-right text-bad">+{m.slip_days} d</td>
                  <td className="text-[12px]">{m.notes || '—'}</td>
                </tr>
              ))}</tbody></table>
          </div>
        ) : <p className="text-[13px] text-mute">No milestone is behind plan.</p>}
      </section>

      <section className="mb-4">
        <h3 className="mb-1.5">Open risks ({openRisks.length})</h3>
        {openRisks.length ? <ul className="divide-y divide-mute-100 rounded border border-mute-200 bg-surface">{openRisks.map((r) => (
          <li key={r.id} className="px-3 py-2">
            <div className="flex items-center justify-between gap-2"><span className="font-medium">{r.title}</span><StatusPill status={r.severity} /></div>
            <div className="text-[12px] text-ink-600">{r.description}</div>
            <div className="mt-0.5 text-[11.5px] text-mute"><span className="num">{r.risk_no}</span> · {r.detected_by === 'rule' ? `rule ${r.rule_code}` : 'raised manually'} · {r.mitigations} mitigation(s) · {r.escalations} escalation(s) · <StatusPill status={r.status} /></div>
          </li>
        ))}</ul> : <p className="text-[13px] text-mute">None recorded{order.projected_slip_days > 0 ? ' — use “Detect risks” to record the slip as a risk.' : '.'}</p>}
      </section>

      <section className="mb-4">
        <h3 className="mb-1.5">Department communication ({openEsc.length} open)</h3>
        {escalations.length ? <div className="space-y-3">{escalations.map((e) => (
          <div key={e.id} className="rounded-lg border border-mute-200 bg-surface p-3">
            <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
              <span><Link to={`/escalations?id=${e.id}`} className="num font-semibold">{e.esc_no}</Link> → {e.department_name ?? e.to_department} · {e.owner_name}<span className="block text-[12px] text-mute">{e.reason}</span></span>
              <span className="shrink-0 text-right"><StatusPill status={e.status} /><span className={clsx('num block text-[11px]', e.is_overdue ? 'text-bad' : 'text-mute')}>expected {fmt.date(e.expected_resolution_date)}</span></span>
            </div>
            <div className="mb-2"><StatusStepper e={e} /></div>
            <EscalationThread e={e} compact />
          </div>
        ))}</div> : <p className="text-[13px] text-mute">No escalations.</p>}
      </section>

      {can('escalations.create') && (
        <div className="mb-5 flex flex-wrap gap-2">
          <button className="btn-primary" onClick={() => setEsc({ to_department: escDept, severity: ['none', 'low'].includes(order.risk_level) ? 'medium' : order.risk_level, reason: ex.reasons[0]?.text ?? '' })}>Escalate to {escDept}</button>
          <button className="btn-secondary" onClick={() => nav(`/simulator?order=${order.id}&exf=${order.projected_ex_factory}`)}>Simulate revised ex-factory</button>
          <button className="btn-secondary" onClick={() => nav(`/feasibility?order=${order.id}`)}>Re-assess feasibility</button>
        </div>
      )}

      <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h3>Milestones</h3><SourceStamp source={['PROD', 'QA', 'WHL']} /></div>
      <MilestoneTimeline orderId={order.id} />
      {esc && <RaiseEscalationModal orderId={order.id} risk={openRisks[0]} preset={esc} onClose={() => setEsc(null)} />}
    </Drawer>
  );
}

export function ControlTower() {
  const { can } = useSession();
  const money = can('orders.view_commercial');
  const { run, busy } = useAction();
  const [sp, setSp] = useSearchParams();
  const { rows: orders } = useRows<any>('v_order_summary', { filters: [['status', 'in', ACTIVE]], order: [['ex_factory_date', 'asc']] });
  const { rows: ms } = useRows<any>('v_milestones', { filters: [['sales_order_id', 'in', orders.map((o) => o.id)]], order: [['seq', 'asc']] }, orders.length > 0);
  const { rows: buyers } = useRows<any>('v_buyer_summary', { columns: 'id,credit_status,late_penalty_pct_per_week' });
  const { rows: allocs } = useRows<any>('order_allocations', { columns: 'sales_order_id,status', filters: [['status', 'in', ['sent_to_ppc', 'confirmed', 'pending_approval']]] });
  const { rows: risks } = useRows<any>('v_risk_summary', { filters: [['status', 'neq', 'closed']] });
  const { rows: escs } = useRows<any>('v_escalation_summary', { order: [['raised_at', 'desc']] });
  const [suggest, setSuggest] = useState<RiskSuggestion[] | null>(null);
  const sel = sp.get('order');
  const setSel = (id: string | null) => setSp(id ? { order: id } : {});
  const penaltyOf = (o: any) => Number(buyers.find((b) => b.id === o.buyer_id)?.late_penalty_pct_per_week ?? 0);

  const rows = useMemo(() => orders.map((o) => {
    const ex = explainRiskLevel(o, ms.filter((m) => m.sales_order_id === o.id).map((m) => ({ ...m, slip_days: Number(m.slip_days) })), risks.filter((r) => r.sales_order_id === o.id), penaltyOf(o));
    return { ...o, why: ex.headline, penalty: ex.penaltyUsd, has_reason: ex.reasons.length > 0 };
  }), [orders, ms, risks, buyers]); // eslint-disable-line react-hooks/exhaustive-deps

  const k = useMemo(() => ({
    total: orders.length,
    ok: orders.filter((o) => o.risk_level === 'none' || o.risk_level === 'low').length,
    watch: orders.filter((o) => o.risk_level === 'medium').length,
    high: orders.filter((o) => o.risk_level === 'high').length,
    critical: orders.filter((o) => o.risk_level === 'critical').length,
    valueAtRisk: orders.filter((o) => ['high', 'critical'].includes(o.risk_level)).reduce((a, o) => a + Number(o.total_value_usd), 0),
  }), [orders]);

  const runDetection = () => {
    const input = orders.map((o) => {
      const b = buyers.find((x) => x.id === o.buyer_id);
      return { ...o, total_value_usd: Number(o.total_value_usd), late_penalty_pct_per_week: Number(b?.late_penalty_pct_per_week ?? 0), credit_status: b?.credit_status ?? null, has_allocation: allocs.some((a) => a.sales_order_id === o.id) };
    });
    setSuggest(detectRisks(input, ms.map((m) => ({ ...m, slip_days: Number(m.slip_days) })), todayIso()));
  };
  const isNew = (s: RiskSuggestion) => !risks.some((r) => r.sales_order_id === s.sales_order_id && r.rule_code === s.rule_code);
  const selOrder = orders.find((o) => o.id === sel);
  const openEsc = escs.filter((e) => e.status !== 'resolved');

  return (
    <>
      <PageHeader title="Order control tower" subtitle="Click any order to see where and why it is at risk. Production, Quality, Procurement and Logistics progress updates automatically from the owning departments."
        actions={<><SourceStamp source={['PROD', 'QA', 'WHL']} />{can('risks.create') && <button className="btn-primary" onClick={runDetection}><ScanSearch size={14} />Detect risks</button>}</>} />
      <KpiStrip>
        <Kpi label="Active orders" value={k.total} />
        <Kpi label="On track" value={k.ok} tone="ok" />
        <Kpi label="Watch (1–4 d slip)" value={k.watch} tone={k.watch ? 'warn' : undefined} />
        <Kpi label="High risk" value={k.high} tone={k.high ? 'bad' : undefined} />
        <Kpi label="Critical" value={k.critical} tone={k.critical ? 'bad' : undefined} />
        {money ? <Kpi label="Value at risk" value={fmt.usdK(k.valueAtRisk)} sub={`${openEsc.length} open escalations`} />
          : <Kpi label="Open escalations" value={openEsc.length} tone={openEsc.length ? 'warn' : undefined} />}
      </KpiStrip>
      {suggest && (
        <Panel className="mt-4" title={`Risk detection — ${suggest.length} finding(s)`} note="Deterministic rules (MS_SLIP, MAT_LATE, QA_FAIL, CREDIT_STATUS, NO_ALLOCATION). Existing open risks with the same rule are updated, not duplicated."
          actions={<><button className="btn-secondary btn-sm" disabled={busy || !suggest.some(isNew)} onClick={async () => { for (const s of suggest.filter(isNew)) await run('raise_risk', { ...s, detected_by: 'rule' }); setSuggest(null); }}>Raise all new ({suggest.filter(isNew).length})</button><button className="btn-ghost btn-sm" onClick={() => setSuggest(null)}>Close</button></>} bodyClass="p-0 overflow-x-auto">
          {suggest.length ? <table className="tbl"><thead><tr><th>Order</th><th>Rule</th><th>Finding</th><th>Severity</th><th className="text-right">Impact</th><th>Suggested dept</th><th /></tr></thead>
            <tbody>{suggest.map((s, i) => <tr key={i}><td className="num"><button className="text-accent underline" onClick={() => setSel(s.sales_order_id)}>{s.order_no}</button></td><td className="num text-[12px]">{s.rule_code}</td><td><div>{s.title}</div><div className="text-[12px] text-mute">{s.description}</div></td><td><StatusPill status={s.severity} /></td><td className="num text-right">{s.impact_days ? `${s.impact_days} d` : '—'}{s.impact_value_usd ? <div className="text-[11px] text-mute">{fmt.usd(s.impact_value_usd)}</div> : null}</td><td>{s.suggested_department}</td>
              <td>{isNew(s) ? <button className="btn-secondary btn-sm" disabled={busy} onClick={() => run('raise_risk', { ...s, detected_by: 'rule' }, `Risk raised for ${s.order_no}`)}>Raise</button> : <Pill>already open</Pill>}</td></tr>)}</tbody></table> : <Empty>No risks detected.</Empty>}
        </Panel>
      )}
      <div className="mt-4">
        <DataTable rows={rows} onRowClick={(r) => setSel(r.id)} csvName="control-tower" rowClassName={(r) => (r.id === sel ? 'bg-accent-50' : undefined)} searchKeys={['order_no', 'buyer_name', 'factory_code', 'categories', 'why']}
          initialSort={{ key: 'risk_level', dir: 'desc' }}
          filters={[
            { key: 'risk', label: 'Risk', options: ['critical', 'high', 'medium', 'low', 'none'].map((s) => ({ value: s, label: fmt.label(s) })), match: (r, v) => r.risk_level === v },
            { key: 'status', label: 'Status', options: ACTIVE.map((s) => ({ value: s, label: fmt.label(s) })), match: (r, v) => r.status === v },
          ]}
          columns={[
            { key: 'order_no', label: 'Order', render: (r) => <><div className="num font-medium text-accent underline decoration-accent/30 underline-offset-2">{r.order_no}</div><div className="text-[11px] text-mute">{r.buyer_name}</div></> },
            { key: 'risk_level', label: 'Risk', value: (r) => ({ none: 0, low: 1, medium: 2, high: 3, critical: 4 } as any)[r.risk_level], render: (r) => <StatusPill status={r.risk_level} /> },
            { key: 'why', label: 'Where & why', render: (r) => r.has_reason ? <span className="line-clamp-2 max-w-[340px] text-[12.5px]" title={r.why}>{r.why}</span> : <span className="text-[12px] text-ok">On track</span> },
            { key: 'factory_code', label: 'Factory', render: (r) => r.factory_code ?? <span className="text-mute">—</span> },
            { key: 'progress', label: 'Milestones', sortable: false, render: (r) => <div className="flex gap-1">{ms.filter((m) => m.sales_order_id === r.id).map((m) => <span key={m.id} title={`${m.milestone_name}: ${m.status}`} className={clsx('h-2.5 w-2.5 rounded-sm', DOT[m.status])} />)}</div> },
            { key: 'ex_factory_date', label: 'Ex-factory', render: (r) => <span className="num">{fmt.date(r.ex_factory_date)}</span> },
            { key: 'projected_ex_factory', label: 'Projected', render: (r) => <span className={clsx('num', r.projected_slip_days > 0 && 'text-bad')}>{fmt.date(r.projected_ex_factory)}</span> },
            { key: 'projected_slip_days', label: 'Slip', align: 'right', render: (r) => <span className={clsx('num', r.projected_slip_days > 0 && 'text-bad')}>{fmt.days(r.projected_slip_days)}</span> },
            ...(money ? [{ key: 'penalty', label: 'Penalty', align: 'right' as const, render: (r: any) => <span className={clsx('num', r.penalty > 0 && 'text-bad')}>{r.penalty ? fmt.usdK(r.penalty) : '—'}</span> }] : []),
            { key: 'open_escalations', label: 'Esc.', align: 'right', render: (r) => <span className="num">{r.open_escalations || ''}</span> },
          ]} />
      </div>
      {selOrder && <OrderRiskDrawer order={selOrder} milestones={ms.filter((m) => m.sales_order_id === selOrder.id)} risks={risks.filter((r) => r.sales_order_id === selOrder.id)} escalations={escs.filter((e) => e.sales_order_id === selOrder.id)} penaltyPct={penaltyOf(selOrder)} onClose={() => setSel(null)} />}
    </>
  );
}
