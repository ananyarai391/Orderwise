import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import clsx from 'clsx';
import { useAction, useComputed, useRows } from '@/app/hooks';
import { useSession } from '@/app/session';
import { loadDecisionContext, loadOrderInput } from '@/api/decision';
import { CRITERION_LABELS, DEFAULT_WEIGHTS, scoreFactories, type Criterion, type Weights } from '@/domain/allocation';
import { Bar, Field, Notice, PageHeader, Panel, Pill, StatusPill, Empty, Spinner } from '@/components/ui';
import { SourceStamp } from '@/components/SourceStamp';
import { fmt } from '@/lib/format';
import { OrderPicker, useOrderParam } from './common';

export function AllocationPage() {
  const { orderId, setOrderId } = useOrderParam();
  const { db, can } = useSession();
  const canWrite = can('allocation.create');
  const canOverride = can('allocation.override');
  const { run, busy } = useAction();
  const [weights, setWeights] = useState<Weights>(DEFAULT_WEIGHTS);
  const [sel, setSel] = useState<Record<string, number>>({});
  const [reason, setReason] = useState('');
  const { rows: history } = useRows<any>('order_allocations', { filters: [['sales_order_id', 'eq', orderId]], order: [['created_at', 'desc']] }, !!orderId);
  const { rows: factories } = useRows<any>('factories');
  const base = useComputed(['alloc-base', orderId], async () => {
    const { order, header } = await loadOrderInput(db, orderId);
    const ctx = await loadDecisionContext(db, { buyerId: order.buyer_id, excludeOrderId: orderId });
    return { order, header, ctx };
  }, !!orderId);
  const res = useMemo(() => (base.data ? scoreFactories(base.data.order, base.data.ctx, weights) : null), [base.data, weights]);
  useEffect(() => {
    if (!res) return;
    setSel(Object.fromEntries(res.recommendation.lines.map((l) => [l.factory_id, l.quantity])));
    setReason('');
  }, [res]);

  const total = base.data?.header.total_qty ?? 0;
  const picked = Object.values(sel).reduce((a, b) => a + (b || 0), 0);
  const recommended = res?.recommendation.lines.map((l) => ({ factory_id: l.factory_id, quantity: l.quantity })) ?? [];
  const isOverride = res ? JSON.stringify([...recommended].sort((a, b) => a.factory_id.localeCompare(b.factory_id))) !== JSON.stringify(Object.entries(sel).filter(([, q]) => q > 0).map(([factory_id, quantity]) => ({ factory_id, quantity })).sort((a, b) => a.factory_id.localeCompare(b.factory_id))) : false;
  const live = history.filter((h) => !['superseded', 'rejected'].includes(h.status));
  const h = base.data?.header;
  const eligibleStatus = h && ['pending_approval', 'confirmed', 'in_production', 'on_hold'].includes(h.status);

  const send = async () => {
    if (!res) return;
    const selected = Object.entries(sel).filter(([, q]) => q > 0).map(([fid, q]) => {
      const f = res.factories.find((x) => x.evaluation.factory_id === fid)!;
      const share = total ? q / total : 0;
      return { factory_id: fid, quantity: q, sah: Math.round(f.evaluation.sah * share * 10) / 10, est_cost_usd: Math.round(f.evaluation.productionCostUsd * share), score: f.weighted, score_breakdown: f.scores };
    });
    await run<any>('save_allocation', {
      sales_order_id: orderId, weights, recommended, selected, override_reason: isOverride ? reason : '',
      result: { type: res.recommendation.type, explanation: res.recommendation.explanation, factories: res.factories.map((f) => ({ code: f.evaluation.factory_code, eligible: f.eligible, weighted: f.weighted, scores: f.scores, slack: f.evaluation.slackDays })) },
    }, (x: any) => (x.override ? 'Override submitted for Sales Manager approval' : 'Allocation proposal sent to PPC'));
  };

  return (
    <>
      <PageHeader title="Multi-factory allocation" subtitle="Compare factories, adjust criterion weights, accept the recommendation or override with a reason. Output is a proposal to PPC — final production scheduling stays with PPC/Production." />
      <Panel className="mb-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Sales order" className="min-w-[320px] flex-1"><OrderPicker value={orderId} onChange={setOrderId} statuses={['pending_approval', 'confirmed', 'in_production', 'on_hold']} /></Field>
          {orderId && <Link className="pb-2 text-[12.5px]" to={`/orders/${orderId}`}>Open order →</Link>}
        </div>
      </Panel>
      {!orderId ? <Empty>Select an order to compare factories.</Empty> : base.loading || !res ? <div className="p-6"><Spinner label="Scoring factories…" /></div> : base.error ? <Notice tone="bad">{base.error.message}</Notice> : (
        <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
          <div className="space-y-4">
            <div className={clsx('rounded-md border p-4', res.recommendation.type === 'none' ? 'border-bad/40 bg-bad-100/50' : 'border-info/40 bg-info-100/50')}>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-mute">Recommendation</div>
              <div className="text-[18px] font-semibold">{res.recommendation.type === 'single' ? `Allocate to ${res.factories.find((f) => f.evaluation.factory_id === res.recommendation.lines[0].factory_id)?.evaluation.factory_name}` : res.recommendation.type === 'split' ? `Split across ${res.recommendation.lines.length} factories` : 'No feasible allocation'}</div>
              <ul className="mt-1 text-[13px]">{res.recommendation.explanation.map((x, i) => <li key={i}>· {x}</li>)}</ul>
            </div>
            <Panel title="Factory comparison" note="Scores 0–100 per criterion (higher is better); hard filter: factory must be set up for every garment category in the order" actions={<SourceStamp source={["PPC", "INV"]} />} bodyClass="p-0 overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>Factory</th>{(Object.keys(CRITERION_LABELS) as Criterion[]).map((c) => <th key={c} className="text-right">{CRITERION_LABELS[c]}</th>)}<th className="text-right">Weighted</th><th className="text-right">Allocate qty</th></tr></thead>
                <tbody>{[...res.factories].sort((a, b) => b.weighted - a.weighted).map((f) => {
                  const e = f.evaluation;
                  const recQ = res.recommendation.lines.find((l) => l.factory_id === e.factory_id)?.quantity;
                  return (
                    <tr key={e.factory_id} className={clsx(!f.eligible && 'opacity-55')}>
                      <td className="min-w-[220px]">
                        <div className="font-medium">{e.factory_name} {recQ ? <Pill tone="info">recommended</Pill> : null} {e.specialised && <Pill tone="ok">specialist</Pill>}</div>
                        <div className="text-[11.5px] text-mute">{f.eligible ? <>SAH {fmt.num(e.sah)} · load {e.deadlinePassed ? 'deadline passed' : fmt.pct(e.schedule?.loadPctOfFree, 0)}{e.inProduction ? ` · ${fmt.num(e.remainingQty)} pcs left to sew` : ''} · slack {e.slackDays ?? '—'} d · eff {fmt.pct(e.efficiency * 100, 0)}{e.newStyle ? ' · new style' : ''} · CM {fmt.usdK(e.productionCostUsd)} · on-time {fmt.prob(e.onTimeProbability)}</> : f.reasons[0]}</div>
                      </td>
                      {(Object.keys(CRITERION_LABELS) as Criterion[]).map((c) => (
                        <td key={c} className="text-right">{f.eligible ? <div className="ml-auto w-[70px]"><div className="num text-[12px]">{f.scores[c]}</div><Bar value={f.scores[c]} tone={f.scores[c] >= 70 ? 'ok' : f.scores[c] >= 40 ? 'warn' : 'bad'} /></div> : '—'}</td>
                      ))}
                      <td className="num text-right text-[14px] font-medium">{f.eligible ? f.weighted : '—'}</td>
                      <td className="text-right">
                        <input className="input num h-7 w-24 text-right" type="number" step={10} min={0} disabled={!f.eligible || !canWrite} value={sel[e.factory_id] ?? ''} placeholder="0"
                          onChange={(ev) => setSel({ ...sel, [e.factory_id]: Math.max(0, Number(ev.target.value)) })} aria-label={`Quantity for ${e.factory_name}`} />
                      </td>
                    </tr>
                  );
                })}</tbody>
                <tfoot><tr className="bg-canvas"><td colSpan={8} className="text-right text-[12px]">Allocated / order quantity</td><td className={clsx('num text-right font-medium', picked !== total && 'text-bad')}>{fmt.num(picked)} / {fmt.num(total)}</td></tr></tfoot>
              </table>
            </Panel>
            {canWrite && eligibleStatus && (
              <Panel title="Send proposal to PPC">
                {isOverride && <Field label={canOverride ? 'Override reason (required — recorded with the allocation)' : 'Override reason (required — a Sales Manager will review it)'} className="mb-3"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Buyer-nominated factory, audit status, strategic loading" /></Field>}
                <div className="flex flex-wrap items-center gap-2">
                  <button className="btn-secondary" onClick={() => setSel(Object.fromEntries(res.recommendation.lines.map((l) => [l.factory_id, l.quantity])))}>Reset to recommendation</button>
                  <button className="btn-primary" disabled={busy || picked !== total || (isOverride && !reason.trim()) || picked === 0} onClick={send}>{isOverride ? (canOverride ? 'Apply override and send to PPC' : 'Submit override for approval') : 'Send proposal to PPC'}</button>
                  {picked !== total && <span className="text-[12px] text-bad">Quantities must add up to {fmt.num(total)}.</span>}
                </div>
                <p className="mt-2 text-[11.5px] text-mute">The proposal is sent to PPC, who schedule the lines. {isOverride ? (canOverride ? 'As a Sales Manager your override is applied immediately and the reason is recorded.' : 'Your override is sent to a Sales Manager for approval.') : ''}</p>
              </Panel>
            )}
          </div>
          <div className="space-y-4">
            <Panel title="Criterion weights" actions={<button className="btn-ghost btn-sm" onClick={() => setWeights(DEFAULT_WEIGHTS)}>Defaults</button>}>
              {(Object.keys(CRITERION_LABELS) as Criterion[]).map((c) => (
                <label key={c} className="mb-2 block">
                  <span className="flex justify-between text-[12px]"><span>{CRITERION_LABELS[c]}</span><span className="num">{weights[c]}</span></span>
                  <input type="range" min={0} max={50} value={weights[c]} onChange={(e) => setWeights({ ...weights, [c]: Number(e.target.value) })} className="w-full accent-[#0E6E86]" />
                </label>
              ))}
              <p className="text-[11.5px] text-mute">Weighted score = Σ weight × score ÷ Σ weights.</p>
            </Panel>
            <Panel title="Allocation history" bodyClass="p-0">
              {history.length ? <ul className="divide-y divide-mute-100">{history.map((a) => (
                <li key={a.id} className="px-4 py-2 text-[12.5px]"><div className="flex justify-between"><span>{factories.find((f) => f.id === a.factory_id)?.code} · <span className="num">{fmt.num(a.quantity)}</span> pcs</span><StatusPill status={a.status} /></div>
                  <div className="text-[11.5px] text-mute">{fmt.dateTime(a.created_at)}{a.override_reason ? ` · override: ${a.override_reason}` : ''}</div></li>
              ))}</ul> : <Empty>No proposals yet.</Empty>}
              {live.length > 0 && <div className="border-t border-mute-100 px-4 py-2 text-[11.5px] text-mute">A new proposal supersedes the current one.</div>}
            </Panel>
          </div>
        </div>
      )}
    </>
  );
}
