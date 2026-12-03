import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { useAction, useComputed, useRows } from '@/app/hooks';
import { useSession } from '@/app/session';
import { loadDecisionContext, loadOrderInput } from '@/api/decision';
import { simulate, type ChangeSet, type Snapshot } from '@/domain/impact';
import { Field, Modal, Notice, PageHeader, Panel, Pill, Empty, Spinner } from '@/components/ui';
import { fmt } from '@/lib/format';
import { OrderPicker } from './common';

type Spec = { sam: string; gsm: string; trims: string };

export function SimulatorPage() {
  const [sp, setSp] = useSearchParams();
  const orderId = sp.get('order') ?? '';
  const { db, can } = useSession();
  const canWrite = can('orders.edit');
  const { run, busy } = useAction();
  const { rows: factories } = useRows<any>('factories', { order: [['code', 'asc']] });
  const { rows: colours } = useRows<any>('colours');
  const { rows: amends } = useRows<any>('order_amendments', { filters: [['sales_order_id', 'eq', orderId], ['status', 'eq', 'pending_approval']] }, !!orderId);
  const base = useComputed(['sim-base', orderId], async () => {
    const { order, header } = await loadOrderInput(db, orderId);
    const ctx = await loadDecisionContext(db, { buyerId: order.buyer_id, excludeOrderId: orderId });
    return { order, header, ctx };
  }, !!orderId);
  const [factoryId, setFactoryId] = useState('');
  const [qty, setQty] = useState('');
  const [exf, setExf] = useState('');
  const [del, setDel] = useState('');
  const [price, setPrice] = useState('');
  const [colR, setColR] = useState<Record<string, number> | null>(null);
  const [sizeR, setSizeR] = useState<Record<string, number> | null>(null);
  const [specs, setSpecs] = useState<Record<string, Spec>>({});
  const [submit, setSubmit] = useState(false);
  const [reason, setReason] = useState('');
  const [buyerRef, setBuyerRef] = useState('');

  const reset = () => {
    if (!base.data) return;
    const { order, header } = base.data;
    setQty(String(header.total_qty));
    setExf(sp.get('exf') || order.ex_factory_date);
    setDel(order.delivery_date);
    setPrice(String(order.lines[0]?.unit_price_usd ?? ''));
    setColR(null); setSizeR(null);
    setSpecs(Object.fromEntries(order.lines.map((l) => [l.style_id, { sam: String(l.sam), gsm: '', trims: String(l.trims_cost_inr) }])));
    setFactoryId(header.primary_factory_id ?? '');
  };
  useEffect(reset, [base.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const marg = useMemo(() => {
    if (!base.data) return { colours: {} as Record<string, number>, sizes: {} as Record<string, number> };
    const all = base.data.order.lines.flatMap((l) => l.variants);
    const tot = all.reduce((a, v) => a + v.quantity, 0) || 1;
    const c: Record<string, number> = {}, s: Record<string, number> = {};
    for (const v of all) { c[v.colourId] = (c[v.colourId] ?? 0) + v.quantity; s[v.sizeCode] = (s[v.sizeCode] ?? 0) + v.quantity; }
    const pct = (m: Record<string, number>) => Object.fromEntries(Object.entries(m).map(([k, q]) => [k, Math.round((q / tot) * 10000) / 100]));
    return { colours: pct(c), sizes: pct(s) };
  }, [base.data]);

  const result = useMemo(() => {
    if (!base.data) return null;
    const { order, ctx } = base.data;
    const fid = factoryId || base.data.header.primary_factory_id || ctx.factories.find((f) => f.capabilities.some((c) => c.category_code === order.lines[0]?.category_code))?.id;
    if (!fid) return null;
    const ch: ChangeSet = {};
    const curQty = order.lines.reduce((a, l) => a + l.variants.reduce((s, v) => s + v.quantity, 0), 0);
    if (qty && Number(qty) !== curQty) ch.totalQuantity = Number(qty);
    if (exf && exf !== order.ex_factory_date) ch.exFactoryDate = exf;
    if (del && del !== order.delivery_date) ch.deliveryDate = del;
    if (price && Number(price) !== order.lines[0]?.unit_price_usd) ch.unitPriceUsd = Number(price);
    if (colR) ch.colourRatios = colR;
    if (sizeR) ch.sizeRatios = sizeR;
    const sc: ChangeSet['specs'] = {};
    for (const l of order.lines) {
      const s = specs[l.style_id];
      if (!s) continue;
      const e: any = {};
      if (s.sam && Number(s.sam) !== l.sam) e.sam = Number(s.sam);
      if (s.gsm && l.fabric_uom === 'kg' && l.gsm && Number(s.gsm) !== l.gsm) { e.gsm_to = Number(s.gsm); e.gsm_from = l.gsm; }
      if (s.trims && Number(s.trims) !== l.trims_cost_inr) e.trims_cost_inr = Number(s.trims);
      if (Object.keys(e).length) sc[l.style_id] = e;
    }
    if (Object.keys(sc).length) ch.specs = sc;
    try { return { sim: simulate(order, ch, ctx, fid), changed: Object.keys(ch).length > 0, error: null as string | null }; }
    catch (e) { return { sim: null, changed: false, error: (e as Error).message }; }
  }, [base.data, factoryId, qty, exf, del, price, colR, sizeR, specs]);

  const gsmOf = (sid: string) => base.data?.order.lines.find((l) => l.style_id === sid)?.gsm ?? null;

  const sim = result?.sim;
  const h = base.data?.header ?? {};
  const pending = amends[0];
  const colTotal = colR ? Object.values(colR).reduce((a, b) => a + b, 0) : 100;
  const sizeTotal = sizeR ? Object.values(sizeR).reduce((a, b) => a + b, 0) : 100;

  return (
    <>
      <PageHeader title="Order change impact simulator" subtitle="Change quantity, dates, colour/size ratios, specification or price; everything is recalculated with the same engines as feasibility and allocation. Nothing is saved until you submit an amendment for approval." />
      <Panel className="mb-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Sales order" className="min-w-[320px] flex-1"><OrderPicker value={orderId} onChange={(id) => setSp(id ? { order: id } : {})} statuses={['pending_approval', 'confirmed', 'in_production', 'on_hold']} /></Field>
          <Field label="Evaluate at factory"><select className="input w-56" value={factoryId} onChange={(e) => setFactoryId(e.target.value)} disabled={!orderId}><option value="">{h?.factory_code ? `Allocated (${h.factory_code})` : 'First capable'}</option>{factories.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></Field>
          {orderId && <Link className="pb-2 text-[12.5px]" to={`/orders/${orderId}`}>Open order →</Link>}
        </div>
      </Panel>
      {!orderId ? <Empty>Select an order to simulate changes.</Empty> : base.loading || !base.data ? <div className="p-6"><Spinner label="Loading order and capacity…" /></div> : base.error ? <Notice tone="bad">{base.error.message}</Notice> : (
        <div className="grid gap-4 xl:grid-cols-[360px_1fr]">
          <div className="space-y-4">
            <Panel title="Changes" actions={<button className="btn-ghost btn-sm" onClick={reset}>Reset</button>}>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Total quantity" className="col-span-2" hint={`Current ${fmt.num(h.total_qty)} pcs`}><input className="input num" type="number" step={100} value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
                <Field label="Ex-factory date"><input className="input num" type="date" value={exf} onChange={(e) => setExf(e.target.value)} /></Field>
                <Field label="Delivery date"><input className="input num" type="date" value={del} onChange={(e) => setDel(e.target.value)} /></Field>
                <Field label="Unit price USD" hint={`Current ${fmt.usd(base.data.order.lines[0]?.unit_price_usd, 2)}`}><input className="input num" type="number" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
              </div>
            </Panel>
            <Panel title="Colour ratio" actions={<span className={clsx('num text-[12px]', Math.abs(colTotal - 100) > 0.01 ? 'text-bad' : 'text-mute')}>{colTotal.toFixed(2)}%</span>}>
              {Object.entries(colR ?? marg.colours).map(([cid, pct]) => (
                <div key={cid} className="mb-1.5 flex items-center gap-2"><span className="flex-1 text-[13px]">{colours.find((c) => c.id === cid)?.name}</span>
                  <input className="input num h-7 w-24 text-right" type="number" step="0.5" value={pct} onChange={(e) => setColR({ ...(colR ?? marg.colours), [cid]: Number(e.target.value) })} /></div>
              ))}
            </Panel>
            <Panel title="Size ratio" actions={<span className={clsx('num text-[12px]', Math.abs(sizeTotal - 100) > 0.01 ? 'text-bad' : 'text-mute')}>{sizeTotal.toFixed(2)}%</span>}>
              <div className="grid grid-cols-3 gap-2">{Object.entries(sizeR ?? marg.sizes).map(([s, pct]) => (
                <label key={s}><span className="label">{s}</span><input className="input num h-7 text-right" type="number" step="0.5" value={pct} onChange={(e) => setSizeR({ ...(sizeR ?? marg.sizes), [s]: Number(e.target.value) })} /></label>
              ))}</div>
            </Panel>
            <Panel title="Specification">
              {base.data.order.lines.map((l) => (
                <div key={l.style_id} className="mb-2">
                  <div className="mb-1 text-[12px] font-medium">{l.style_code}</div>
                  <div className="grid grid-cols-3 gap-2">
                    <label><span className="label">SAM</span><input className="input num h-7" type="number" step="0.1" value={specs[l.style_id]?.sam ?? ''} onChange={(e) => setSpecs({ ...specs, [l.style_id]: { ...specs[l.style_id], sam: e.target.value } })} /></label>
                    <label><span className="label">GSM {gsmOf(l.style_id) ? `(${gsmOf(l.style_id)})` : ''}</span><input className="input num h-7" type="number" disabled={l.fabric_uom !== 'kg' || !gsmOf(l.style_id)} placeholder={String(gsmOf(l.style_id) ?? 'n/a')} value={specs[l.style_id]?.gsm ?? ''} onChange={(e) => setSpecs({ ...specs, [l.style_id]: { ...specs[l.style_id], gsm: e.target.value } })} /></label>
                    <label><span className="label">Trims ₹</span><input className="input num h-7" type="number" step="0.5" value={specs[l.style_id]?.trims ?? ''} onChange={(e) => setSpecs({ ...specs, [l.style_id]: { ...specs[l.style_id], trims: e.target.value } })} /></label>
                  </div>
                </div>
              ))}
            </Panel>
          </div>
          <div className="space-y-4">
            {result?.error && <Notice tone="bad">{result.error}</Notice>}
            {sim && sim.warnings.map((w) => <Notice key={w} tone="bad">{w}</Notice>)}
            {pending && <Notice tone="warn">{pending.amendment_no} is already awaiting approval for this order — a new amendment can be submitted once it is decided.</Notice>}
            {sim && <ImpactTable before={sim.before} after={sim.after} factoryName={sim.factoryName} />}
            {sim && (
              <div className="grid gap-4 lg:grid-cols-2">
                <Panel title="Fabric by colour" bodyClass="p-0">
                  <table className="tbl"><thead><tr><th>Colour</th><th className="text-right">Before</th><th className="text-right">After</th><th className="text-right">Δ</th></tr></thead>
                    <tbody>{[...new Set([...sim.before.fabricByColour, ...sim.after.fabricByColour].map((f) => f.colour_id + '|' + f.uom))].map((k) => {
                      const b = sim.before.fabricByColour.find((f) => f.colour_id + '|' + f.uom === k);
                      const a = sim.after.fabricByColour.find((f) => f.colour_id + '|' + f.uom === k);
                      const d = (a?.required ?? 0) - (b?.required ?? 0);
                      return <tr key={k}><td>{(a ?? b)!.colour_name} <span className="text-[11px] text-mute">{(a ?? b)!.uom}</span></td><td className="num text-right">{fmt.num(b?.required)}</td><td className="num text-right">{fmt.num(a?.required)}</td><td className={clsx('num text-right', d > 0 ? 'text-bad' : d < 0 ? 'text-ok' : '')}>{d > 0 ? '+' : ''}{fmt.num(d)}</td></tr>;
                    })}</tbody></table>
                </Panel>
                <Panel title="Existing order commitments" note="Committed orders at this factory that would be displaced if the changed order is forced into the current window">
                  {sim.after.displaced.length ? <ul className="space-y-1 text-[13px]">{sim.after.displaced.map((d) => <li key={d.order_no} className="flex justify-between"><span className="num">{d.order_no} <span className="text-mute">ex-fty {fmt.date(d.ex_factory_date)}</span></span><span className="num text-bad">≈ +{d.est_slip_days} d</span></li>)}</ul>
                    : <p className="text-[13px] text-ok">No committed orders displaced.</p>}
                  {sim.before.displaced.length > 0 && <p className="mt-2 text-[12px] text-mute">Before the change: {sim.before.displaced.length} order(s) already affected.</p>}
                </Panel>
              </div>
            )}
            {sim && canWrite && (
              <div className="flex items-center justify-end gap-2">
                <span className="text-[12px] text-mute">{result?.changed ? `Amendment type: ${sim.amendmentType.replace('_', ' ')}` : 'No changes yet'}</span>
                <button className="btn-primary" disabled={!result?.changed || sim.warnings.length > 0 || !!pending} onClick={() => setSubmit(true)}>Submit as amendment</button>
              </div>
            )}
          </div>
        </div>
      )}
      <Modal open={submit} title={`Request amendment on ${h?.order_no}`} onClose={() => setSubmit(false)}
        footer={<><button className="btn-secondary" onClick={() => setSubmit(false)}>Cancel</button><button className="btn-primary" disabled={busy || !reason.trim()} onClick={async () => {
          if (!sim) return;
          const r = await run<any>('request_amendment', { sales_order_id: orderId, amendment_type: sim.amendmentType, reason, buyer_reference: buyerRef, changes: sim.changes, impact: { before: sim.before, after: sim.after, factory: sim.factoryName } }, (x: any) => `${x.amendment_no} submitted for approval`);
          if (r) { setSubmit(false); setReason(''); }
        }}>Submit for approval</button></>}>
        <p className="mb-3 text-[12.5px] text-mute">The before/after impact is stored with the amendment. On approval the order version increments, the matrix/spec/dates are updated, milestones are re-planned, PPC is notified and earlier feasibility assessments are marked stale.</p>
        <div className="grid gap-3"><Field label="Reason (required)"><textarea className="input h-20 py-1.5" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <Field label="Buyer reference"><input className="input" value={buyerRef} onChange={(e) => setBuyerRef(e.target.value)} placeholder="e.g. PO revision number" /></Field></div>
      </Modal>
    </>
  );
}

function ImpactTable({ before, after, factoryName }: { before: Snapshot; after: Snapshot; factoryName: string }) {
  // fifth field: direction of "good"; sixth: how to show the difference
  const pp = (d: number) => `${d > 0 ? '+' : ''}${d.toFixed(1)} pp`;
  const rows: [string, unknown, unknown, (v: any) => string, 'up-good' | 'up-bad' | 'none', ((d: number) => string)?][] = [
    ['Quantity (pcs)', before.totalQty, after.totalQty, (v) => fmt.num(v), 'none'],
    ['Order value', before.valueUsd, after.valueUsd, (v) => fmt.usd(v), 'up-good'],
    ['Order cost', before.costUsd, after.costUsd, (v) => fmt.usd(v), 'up-bad'],
    ['Margin', before.marginPct, after.marginPct, (v) => fmt.pct(v), 'up-good', pp],
    ['Trims sets', before.trimsSets, after.trimsSets, (v) => fmt.num(v), 'none'],
    ['Trims cost ₹', before.trimsCostInr, after.trimsCostInr, (v) => fmt.inr(v), 'up-bad'],
    ['Already sewn (pcs)', before.producedQty, after.producedQty, (v) => fmt.num(v), 'none'],
    ['Still to sew (pcs)', before.remainingQty, after.remainingQty, (v) => fmt.num(v), 'none'],
    ['Production hours still needed (SAH)', before.sah, after.sah, (v) => fmt.num(v), 'up-bad'],
    ['Load on free capacity', before.loadPct, after.loadPct, (v) => (v === null ? 'deadline passed' : fmt.pct(v)), 'up-bad', pp],
    ['Material ready', before.materialReadyDate, after.materialReadyDate, (v) => fmt.date(v), 'up-bad'],
    ['Planned completion', before.completionDate, after.completionDate, (v) => fmt.date(v), 'up-bad'],
    ['Ex-factory', before.exFactoryDate, after.exFactoryDate, (v) => fmt.date(v), 'none'],
    ['Slack before deadline (days)', before.slackDays, after.slackDays, (v) => (v === null ? '—' : String(v)), 'up-good'],
    ['On-time probability', before.onTimeProbability, after.onTimeProbability, (v) => fmt.prob(v), 'up-good', (d) => pp(d * 100)],
    ['Delivery feasible', before.feasible, after.feasible, (v) => (v ? 'Yes' : 'No'), 'none'],
  ];
  return (
    <Panel title="Before vs after" note={`Evaluated at ${factoryName}`} bodyClass="p-0 overflow-x-auto">
      <table className="tbl">
        <thead><tr><th>Measure</th><th className="text-right">Before</th><th className="text-right">After</th><th className="text-right">Change</th></tr></thead>
        <tbody>{rows.map(([l, b, a, f, dir, df]) => {
          const changed = JSON.stringify(a) !== JSON.stringify(b);
          const num = typeof a === 'number' && typeof b === 'number' ? a - b : null; // null/text values show 'changed' instead of a difference
          const good = num === null || num === 0 ? null : dir === 'none' ? null : (num > 0) === (dir === 'up-good');
          return (
            <tr key={l} className={changed ? 'bg-accent-50/50' : ''}>
              <td>{l}</td><td className="num text-right">{f(b)}</td><td className="num text-right font-medium">{f(a)}</td>
              <td className={clsx('num text-right', good === true && 'text-ok', good === false && 'text-bad')}>
                {num !== null && Math.abs(num) > 1e-9 ? (df ? df(num) : `${num > 0 ? '+' : ''}${fmt.num(num, Math.abs(num) < 10 && num % 1 ? 1 : 0)}`) : changed ? <Pill tone={l === 'Delivery feasible' ? (a ? 'ok' : 'bad') : 'info'}>changed</Pill> : ''}
              </td>
            </tr>
          );
        })}</tbody>
      </table>
    </Panel>
  );
}
