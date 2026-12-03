import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import { useAction, useComputed, useRows } from '@/app/hooks';
import { useSession } from '@/app/session';
import { loadDecisionContext, loadOrderInput } from '@/api/decision';
import { assessFeasibility, RECOMMENDATION_LABELS, type FeasibilityResult } from '@/domain/feasibility';
import { Field, Modal, Notice, PageHeader, Panel, Pill, StatusPill, Empty, Spinner } from '@/components/ui';
import { SourceStamp } from '@/components/SourceStamp';
import { fmt } from '@/lib/format';
import { OrderPicker, useOrderParam } from './common';

const REC_TONE: Record<string, string> = {
  accept: 'border-ok/40 bg-ok-100/60', accept_with_conditions: 'border-warn/40 bg-warn-100/50', negotiate_delivery: 'border-warn/40 bg-warn-100/50',
  split_order: 'border-info/40 bg-info-100/60', allocate_other_factory: 'border-info/40 bg-info-100/60', renegotiate_price_qty: 'border-warn/40 bg-warn-100/50', reject: 'border-bad/40 bg-bad-100/60',
};

export function FeasibilityResultView({ r, orderId }: { r: FeasibilityResult; orderId?: string }) {
  const [open, setOpen] = useState<string | null>(null);
  const nav = useNavigate();
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
      <div className="space-y-4">
        <div className={clsx('rounded-md border p-4', REC_TONE[r.primary.recommendation])}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-mute">Recommendation · rule {r.primary.rule}</div>
              <div className="text-[20px] font-semibold">{RECOMMENDATION_LABELS[r.primary.recommendation]}</div>
            </div>
            <div className="flex flex-wrap gap-2">
              {r.primary.recommendation === 'allocate_other_factory' && orderId && <button className="btn-primary btn-sm" onClick={() => nav(`/allocation?order=${orderId}`)}>Open allocation</button>}
              {r.primary.recommendation === 'split_order' && orderId && <button className="btn-primary btn-sm" onClick={() => nav(`/allocation?order=${orderId}`)}>Review split</button>}
              {r.primary.recommendation === 'negotiate_delivery' && orderId && <button className="btn-primary btn-sm" onClick={() => nav(`/simulator?order=${orderId}&exf=${r.earliestFeasibleDate ?? ''}`)}>Simulate revised date</button>}
              {r.primary.recommendation === 'renegotiate_price_qty' && orderId && <button className="btn-primary btn-sm" onClick={() => nav(`/simulator?order=${orderId}`)}>Simulate price / quantity</button>}
            </div>
          </div>
          <ul className="mt-2 space-y-0.5 text-[13px]">{r.primary.reasons.map((x, i) => <li key={i}>· {x}</li>)}</ul>
        </div>
        <Panel title="Seven checks" note={`Assessed at ${r.assessedFactoryName}. Click a check for the numbers behind it.`} bodyClass="p-0">
          <ul className="divide-y divide-mute-100">
            {r.checks.map((c) => (
              <li key={c.key}>
                <button className="flex w-full items-start gap-3 px-4 py-2.5 text-left hover:bg-canvas-200/50" onClick={() => setOpen(open === c.key ? null : c.key)} aria-expanded={open === c.key}>
                  <span className="mt-0.5 w-12 shrink-0"><StatusPill status={c.status} /></span>
                  <span className="flex-1"><span className="font-medium">{c.label}</span><span className="block text-[12.5px] text-ink-600">{c.summary}</span></span>
                  <span className="text-[11px] text-mute">{open === c.key ? '▲' : '▼'}</span>
                </button>
                {open === c.key && c.detail.length > 0 && <ul className="mb-2 ml-[76px] mr-4 space-y-0.5 rounded bg-canvas px-3 py-2 text-[12px]">{c.detail.map((d, i) => <li key={i}>{d}</li>)}</ul>}
              </li>
            ))}
          </ul>
        </Panel>
        {r.alternatives.length > 0 && (
          <Panel title="Other options considered" bodyClass="p-0">
            <ul className="divide-y divide-mute-100">{r.alternatives.map((a, i) => (
              <li key={i} className="px-4 py-2"><span className="font-medium">{RECOMMENDATION_LABELS[a.recommendation]}</span> <span className="num text-[11px] text-mute">rule {a.rule}</span>
                <ul className="text-[12.5px] text-ink-600">{a.reasons.map((x, j) => <li key={j}>· {x}</li>)}</ul></li>
            ))}</ul>
          </Panel>
        )}
      </div>
      <div className="space-y-4">
        <Panel title="Key figures">
          <dl className="kv">
            <dt>On-time probability</dt><dd className="num">{fmt.prob(r.onTimeProbability)}</dd>
            <dt>Earliest feasible ex-factory</dt><dd className="num">{fmt.date(r.earliestFeasibleDate)}</dd>
            <dt>Order value</dt><dd className="num">{fmt.usd(r.metrics.valueUsd)}</dd>
            <dt>Margin</dt><dd className="num">{fmt.pct(r.metrics.marginPct)}</dd>
            <dt>Required SAH</dt><dd className="num">{fmt.num(r.evaluation.sah)}</dd>
            <dt>Material ready</dt><dd className="num">{fmt.date(r.evaluation.material.readyDate)}</dd>
            <dt>Credit after order</dt><dd className="num">{fmt.usdK(r.creditAfter.exposure)} / {fmt.usdK(r.creditAfter.limit)} <StatusPill status={r.creditAfter.status} /></dd>
          </dl>
          <div className="mt-3 space-y-1"><SourceStamp source={["PPC", "INV", "PROC", "FIN"]} /></div>
        </Panel>
        <Panel title="Factory comparison" bodyClass="p-0 overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Factory</th><th className="text-right">Load</th><th className="text-right">Slack</th><th className="text-right">On-time</th><th className="text-right">Score</th></tr></thead>
            <tbody>{r.allocation.factories.map((f) => (
              <tr key={f.evaluation.factory_id} className={f.evaluation.factory_id === r.assessedFactoryId ? 'bg-accent-50' : ''}>
                <td>{f.evaluation.factory_code}{!f.eligible && <span className="ml-1 text-[11px] text-mute">not capable</span>}</td>
                <td className="num text-right">{!f.eligible ? '—' : f.evaluation.deadlinePassed ? 'passed' : fmt.pct(f.evaluation.schedule?.loadPctOfFree, 0)}</td>
                <td className={clsx('num text-right', (f.evaluation.slackDays ?? -1) < 0 && f.eligible && 'text-bad')}>{f.eligible ? (f.evaluation.slackDays ?? '—') : '—'}</td>
                <td className="num text-right">{f.eligible ? fmt.prob(f.evaluation.onTimeProbability) : '—'}</td>
                <td className="num text-right">{f.eligible ? f.weighted : '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        </Panel>
      </div>
    </div>
  );
}

const matchingDecision = (rec?: string) => (rec === 'accept' ? 'accepted' : rec === 'accept_with_conditions' ? 'accepted_with_conditions' : rec === 'reject' ? 'rejected' : 'renegotiate');

export function FeasibilityPage() {
  const { orderId, setOrderId } = useOrderParam();
  const { db, can } = useSession();
  const canWrite = can('feasibility.create');
  const canOverride = can('feasibility.override');
  const { run, busy } = useAction();
  const [factoryId, setFactoryId] = useState('');
  const [savedId, setSavedId] = useState<string | null>(null);
  const [decision, setDecision] = useState<{ decision: string; note: string } | null>(null);
  const { rows: factories } = useRows<any>('factories', { order: [['code', 'asc']] });
  const { rows: history } = useRows<any>('feasibility_assessments', { filters: [['sales_order_id', 'eq', orderId]], order: [['assessed_at', 'desc']] }, !!orderId);
  const res = useComputed(['feasibility', orderId, factoryId], async () => {
    const { order, header } = await loadOrderInput(db, orderId);
    const ctx = await loadDecisionContext(db, { buyerId: order.buyer_id, excludeOrderId: orderId });
    return { header, result: assessFeasibility(order, ctx, factoryId || header.primary_factory_id || null), order };
  }, !!orderId);
  const save = async () => {
    if (!res.data) return;
    const { result: r, order } = res.data;
    const out = await run<any>('save_feasibility_assessment', {
      sales_order_id: orderId, factory_id: r.assessedFactoryId,
      inputs: { ex_factory_date: order.ex_factory_date, total_qty: r.metrics.totalQty, value_usd: r.metrics.valueUsd, factory: r.assessedFactoryName, params_version: 'research_parameters' },
      checks: r.checks, overall_status: r.overall, recommendation: r.primary.recommendation, recommendation_detail: r.primary, alternatives: r.alternatives,
      on_time_probability: r.onTimeProbability, earliest_feasible_date: r.earliestFeasibleDate,
    }, 'Assessment saved with full rule trace');
    if (out) setSavedId(out.id);
  };
  const h = res.data?.header ?? {};
  return (
    <>
      <PageHeader title="Order feasibility engine" subtitle="Seven deterministic checks and a transparent decision table. The final commercial decision stays with the user (and approval rules)." />
      <Panel className="mb-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Sales order" className="min-w-[320px] flex-1"><OrderPicker value={orderId} onChange={(id) => { setOrderId(id); setSavedId(null); setFactoryId(''); }} /></Field>
          <Field label="Assess at factory"><select className="input w-56" value={factoryId} onChange={(e) => setFactoryId(e.target.value)} disabled={!orderId}><option value="">{h?.factory_code ? `Allocated (${h.factory_code})` : 'Best-scoring factory'}</option>{factories.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></Field>
          {orderId && <Link className="pb-2 text-[12.5px]" to={`/orders/${orderId}`}>Open order →</Link>}
        </div>
      </Panel>
      {!orderId ? <Empty>Select an order to assess. Orders awaiting approval are listed first by ex-factory date.</Empty>
        : res.loading ? <div className="p-6"><Spinner label="Running checks…" /></div>
        : res.error ? <Notice tone="bad">{res.error.message}</Notice>
        : res.data && (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className="text-[13px]"><b>{h.order_no}</b> · {h.buyer_name} · {fmt.num(h.total_qty)} pcs · ex-factory {fmt.date(h.ex_factory_date)} · <StatusPill status={h.status} /></span>
              <div className="ml-auto flex gap-2">
                {canWrite && !savedId && <button className="btn-primary" disabled={busy} onClick={save}>Save assessment</button>}
                {canWrite && savedId && <button className="btn-primary" onClick={() => setDecision({ decision: res.data!.result.primary.recommendation === 'reject' ? 'rejected' : res.data!.result.primary.recommendation.startsWith('accept') ? (res.data!.result.primary.recommendation === 'accept' ? 'accepted' : 'accepted_with_conditions') : 'renegotiate', note: '' })}>Record decision</button>}
              </div>
            </div>
            <FeasibilityResultView r={res.data.result} orderId={orderId} />
          </>
        )}
      {orderId && history.length > 0 && (
        <Panel className="mt-4" title="Assessment history" bodyClass="p-0 overflow-x-auto">
          <table className="tbl"><thead><tr><th>Assessed</th><th>Order v</th><th>Overall</th><th>Recommendation</th><th className="text-right">On-time</th><th>Decision</th><th /></tr></thead>
            <tbody>{history.map((x) => <tr key={x.id}><td className="num">{fmt.dateTime(x.assessed_at)}</td><td className="num">v{x.order_version}</td><td><StatusPill status={x.overall_status} /></td><td>{fmt.label(x.recommendation)}</td><td className="num text-right">{fmt.prob(x.on_time_probability)}</td><td>{x.decision ? `${fmt.label(x.decision)} — ${x.decision_note}` : '—'}</td><td>{x.is_stale ? <Pill tone="warn">stale</Pill> : <Pill tone="ok">current</Pill>}</td></tr>)}</tbody></table>
        </Panel>
      )}
      <Modal open={!!decision} title="Record commercial decision" onClose={() => setDecision(null)}
        footer={<><button className="btn-secondary" onClick={() => setDecision(null)}>Cancel</button><button className="btn-primary" disabled={busy || !decision?.note.trim()} onClick={async () => { if (await run('record_feasibility_decision', { id: savedId, ...decision }, 'Decision recorded')) setDecision(null); }}>Record</button></>}>
        {decision && <div className="space-y-3">
          <p className="text-[12.5px] text-mute">The engine recommends; you decide. Acceptance of the order itself still follows the approval rules.</p>
          <Field label="Decision" hint={canOverride ? 'Choosing a different decision than the recommendation is recorded as an override.' : 'Deciding against the recommendation requires a Sales Manager.'}><select className="input" value={decision.decision} onChange={(e) => setDecision({ ...decision, decision: e.target.value })}>{[['accepted', 'Accept'], ['accepted_with_conditions', 'Accept with conditions'], ['renegotiate', 'Renegotiate (delivery / price / quantity)'], ['rejected', 'Reject']].filter(([v]) => canOverride || v === matchingDecision(res.data?.result.primary.recommendation)).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <Field label="Note (required)"><textarea className="input h-20 py-1.5" value={decision.note} onChange={(e) => setDecision({ ...decision, note: e.target.value })} /></Field>
        </div>}
      </Modal>
    </>
  );
}
