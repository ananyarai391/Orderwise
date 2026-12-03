import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAction, useRow, useRows } from '@/app/hooks';
import { useSession } from '@/app/session';
import { DataTable } from '@/components/DataTable';
import { Field, Modal, Notice, PageHeader, Panel, StatusPill, Empty } from '@/components/ui';
import { fmt } from '@/lib/format';
import { addDays, todayIso } from '@/domain/dates';
import { quoteMarginPct } from '@/domain/costing';
import { ApprovalDecision } from '@/features/approvals/Approvals';

export function QuotationList() {
  const nav = useNavigate();
  const [showAll, setShowAll] = useState(false);
  const { rows } = useRows<any>('v_quotation_summary', { order: [['created_at', 'desc']] });
  const list = showAll ? rows : rows.filter((r) => r.status !== 'superseded');
  return (
    <>
      <PageHeader title="Quotations" subtitle="FOB quotations built from versioned costing sheets. Revisions keep the quote number; earlier revisions become superseded." />
      <DataTable rows={list} onRowClick={(r) => nav(`/quotations/${r.id}`)} csvName="quotations" searchKeys={['quote_no', 'buyer_name', 'style_name', 'enquiry_no']}
        toolbar={<label className="flex items-center gap-1.5 text-[12px] text-mute"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Show superseded</label>}
        filters={[{ key: 'status', label: 'Status', options: ['draft', 'pending_approval', 'approved', 'sent', 'accepted', 'rejected', 'superseded'].map((s) => ({ value: s, label: fmt.label(s) })), match: (r, v) => r.status === v }]}
        columns={[
          { key: 'quote_no', label: 'Quotation', render: (r) => <span className="num font-medium">{r.quote_no} r{r.revision_no}</span> },
          { key: 'buyer_name', label: 'Buyer' },
          { key: 'style_name', label: 'Style', render: (r) => <><div>{r.style_name}</div><div className="num text-[11.5px] text-mute">{r.enquiry_no}</div></> },
          { key: 'quantity', label: 'Qty', align: 'right', render: (r) => <span className="num">{fmt.num(r.quantity)}</span> },
          { key: 'fob_usd', label: 'FOB', align: 'right', value: (r) => Number(r.fob_usd), render: (r) => <span className="num">{fmt.usd(r.fob_usd, 2)}</span> },
          { key: 'margin_pct', label: 'Margin', align: 'right', value: (r) => Number(r.margin_pct), render: (r) => <span className={`num ${Number(r.margin_pct) < 12 ? 'text-bad' : ''}`}>{fmt.pct(r.margin_pct)}</span> },
          { key: 'value', label: 'Value', align: 'right', value: (r) => Number(r.fob_usd) * r.quantity, render: (r) => <span className="num">{fmt.usdK(Number(r.fob_usd) * r.quantity)}</span> },
          { key: 'valid_until', label: 'Valid until', render: (r) => <span className={`num ${r.is_expired ? 'text-bad' : ''}`}>{fmt.date(r.valid_until)}</span> },
          { key: 'status', label: 'Status', render: (r) => <><StatusPill status={r.status} />{r.order_no && <span className="num ml-1 text-[11.5px] text-mute">→ {r.order_no}</span>}</> },
        ]} />
    </>
  );
}

export function QuotationDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { can, rank, user } = useSession();
  const canWrite = can('quotations.edit');
  const { run, busy } = useAction();
  const { row: q } = useRow<any>('v_quotation_summary', id);
  const { rows: revisions } = useRows<any>('v_quotation_summary', { filters: [['quote_no', 'eq', q?.quote_no]], order: [['revision_no', 'desc']] }, !!q);
  const { rows: comps } = useRows<any>('costing_components', { filters: [['costing_sheet_id', 'eq', q?.costing_sheet_id]], order: [['sort_order', 'asc']] }, !!q);
  const { row: cs } = useRow<any>('costing_sheets', q?.costing_sheet_id);
  const { rows: nego } = useRows<any>('negotiation_events', { filters: [['quotation_id', 'in', revisions.map((r) => r.id)]], order: [['created_at', 'asc']] }, revisions.length > 0);
  const { rows: approvals } = useRows<any>('v_approval_inbox', { filters: [['entity_type', 'eq', 'quotation'], ['entity_id', 'eq', id]] });
  const [decide, setDecide] = useState<any | null>(null);
  const [ev, setEv] = useState({ party: 'buyer', event_type: 'counter_offer', price_usd: '', quantity: '', delivery_date: '', note: '' });
  const [buyerResp, setBuyerResp] = useState<'accepted' | 'rejected' | null>(null);
  const [respNote, setRespNote] = useState('');
  const [revise, setRevise] = useState(false);
  const [newFob, setNewFob] = useState(0);
  const [convert, setConvert] = useState(false);
  if (!q) return <Empty>Loading quotation…</Empty>;
  const live = !['superseded', 'rejected', 'accepted'].includes(q.status);
  const revMargin = newFob > 0 ? quoteMarginPct(newFob, Number(q.total_cost_usd), Number(q.commission_pct)) : null;

  return (
    <>
      <PageHeader title={<>{q.quote_no} <span className="font-normal text-mute">rev {q.revision_no}</span></>}
        subtitle={<><Link to={`/buyers/${q.buyer_id}`}>{q.buyer_name}</Link> · <Link to={`/enquiries/${q.enquiry_id}`}>{q.enquiry_no}</Link> · {q.style_name} · {fmt.num(q.quantity)} pcs · delivery {fmt.date(q.required_delivery)}</>}
        actions={<>
          <StatusPill status={q.status} />
          {canWrite && q.status === 'approved' && <button className="btn-secondary" disabled={busy} onClick={() => run('set_quotation_status', { id: q.id, status: 'sent' }, 'Marked as sent to buyer')}>Mark sent to buyer</button>}
          {canWrite && ['approved', 'sent'].includes(q.status) && <><button className="btn-secondary" onClick={() => setBuyerResp('rejected')}>Buyer rejected</button><button className="btn-primary" onClick={() => setBuyerResp('accepted')}>Buyer accepted</button></>}
          {canWrite && live && <button className="btn-secondary" onClick={() => { setNewFob(Number(q.fob_usd)); setRevise(true); }}>Revise price</button>}
          {canWrite && q.status === 'accepted' && !q.sales_order_id && <button className="btn-primary" onClick={() => setConvert(true)}>Convert to sales order</button>}
          {q.sales_order_id && <Link className="btn-primary no-underline" to={`/orders/${q.sales_order_id}`}>Open {q.order_no}</Link>}
        </>} />
      {q.is_expired && <Notice tone="warn" className="mb-4">This quotation expired on {fmt.date(q.valid_until)}. Revise it to re-issue with a new validity date.</Notice>}
      {q.status === 'superseded' && <Notice tone="info" className="mb-4">Superseded by a later revision.</Notice>}
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Pricing">
          <dl className="kv">
            <dt>FOB</dt><dd className="num text-[15px] font-medium">{fmt.usd(q.fob_usd, 2)}</dd>
            <dt>Cost (ex-comm.)</dt><dd className="num">{fmt.usd(q.total_cost_usd, 2)} <span className="text-mute">({fmt.inr(q.total_cost_inr)} @ {q.fx_rate})</span></dd>
            <dt>Commission</dt><dd className="num">{q.commission_pct}% = {fmt.usd((Number(q.fob_usd) * Number(q.commission_pct)) / 100, 2)}</dd>
            <dt>Margin</dt><dd className={`num font-medium ${Number(q.margin_pct) < 12 ? 'text-bad' : 'text-ok'}`}>{fmt.pct(q.margin_pct)}</dd>
            <dt>Order value</dt><dd className="num">{fmt.usd(Number(q.fob_usd) * q.quantity)}</dd>
            <dt>Buyer target</dt><dd className="num">{q.target_price_usd ? fmt.usd(q.target_price_usd, 2) : '—'}</dd>
            <dt>Valid until</dt><dd className="num">{fmt.date(q.valid_until)}</dd>
            <dt>Costing</dt><dd><Link to={`/enquiries/${q.enquiry_id}`}>v{q.costing_version}</Link> · SAM {cs?.sam} · eff {cs ? fmt.pct(Number(cs.efficiency) * 100, 0) : '—'}</dd>
          </dl>
        </Panel>
        <Panel title="Cost breakdown (₹ per piece)" bodyClass="p-0">
          <table className="tbl"><tbody>
            {comps.map((c) => <tr key={c.id}><td><div>{c.description}</div><div className="text-[11px] text-mute">{c.component_type} · {Number(c.qty_per_pc)} {c.uom} × ₹{Number(c.rate_inr)}{Number(c.wastage_pct) ? ` +${c.wastage_pct}%` : ''}</div></td><td className="num text-right">{Number(c.amount_inr).toFixed(2)}</td></tr>)}
            {cs && <>
              <tr><td className="text-mute">Direct</td><td className="num text-right">{Number(cs.direct_cost_inr).toFixed(2)}</td></tr>
              <tr><td className="text-mute">× (1 + {cs.overhead_pct}% overhead) × (1 + {cs.finance_pct}% finance)</td><td className="num text-right font-medium">{Number(cs.total_cost_inr).toFixed(2)}</td></tr>
            </>}
          </tbody></table>
        </Panel>
        <Panel title="Approvals" bodyClass="p-0">
          {approvals.length ? <ul className="divide-y divide-mute-100">{approvals.map((a) => (
            <li key={a.id} className="px-4 py-2.5">
              <div className="flex items-center justify-between gap-2"><span className="text-[12.5px] font-medium">{a.rule_code}</span><StatusPill status={a.status} /></div>
              <div className="text-[12px] text-mute">{a.summary}</div>
              {a.status === 'pending' && (rank >= ({ sales_manager: 2, head_of_sales: 3 } as any)[a.required_role] && a.requested_by !== user?.id
                ? <button className="btn-primary btn-sm mt-1.5" onClick={() => setDecide(a)}>Decide</button>
                : <div className="mt-1 text-[11.5px] text-mute">Waiting for {fmt.label(a.required_role)}</div>)}
              {a.status !== 'pending' && <div className="mt-1 text-[11.5px] text-mute">{a.decided_by_name} · {fmt.dateTime(a.decided_at)} {a.comment && `· “${a.comment}”`}</div>}
            </li>
          ))}</ul> : <Empty>No approval needed — margin at or above the floor.</Empty>}
        </Panel>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.3fr]">
        <Panel title="Revision history" bodyClass="p-0">
          <table className="tbl"><thead><tr><th>Rev</th><th className="text-right">FOB</th><th className="text-right">Margin</th><th>Costing</th><th>Created</th><th>Status</th></tr></thead>
            <tbody>{revisions.map((r) => (
              <tr key={r.id} className={r.id === q.id ? 'bg-accent-50' : 'cursor-pointer'} onClick={() => r.id !== q.id && nav(`/quotations/${r.id}`)}>
                <td className="num">r{r.revision_no}</td><td className="num text-right">{fmt.usd(r.fob_usd, 2)}</td><td className="num text-right">{fmt.pct(r.margin_pct)}</td><td className="num">v{r.costing_version}</td><td className="num">{fmt.date(r.created_at)}</td><td><StatusPill status={r.status} /></td>
              </tr>))}</tbody></table>
        </Panel>
        <Panel title="Negotiation log" bodyClass="p-0">
          <ul className="divide-y divide-mute-100">{nego.map((n) => (
            <li key={n.id} className="flex gap-3 px-4 py-2">
              <span className={`w-20 shrink-0 text-[11.5px] font-medium uppercase ${n.party === 'buyer' ? 'text-info' : 'text-accent'}`}>{n.party === 'buyer' ? 'Buyer' : 'ORDERWISE'}</span>
              <span className="flex-1 text-[13px]">{fmt.label(n.event_type)}{n.price_usd ? <> · <span className="num">{fmt.usd(n.price_usd, 2)}</span></> : ''}{n.quantity ? <> · <span className="num">{fmt.num(n.quantity)} pcs</span></> : ''}{n.delivery_date ? ` · delivery ${fmt.date(n.delivery_date)}` : ''}{n.note && <span className="block text-[12px] text-mute">{n.note}</span>}</span>
              <span className="num text-[11.5px] text-mute">{fmt.date(n.event_date)}</span>
            </li>))}</ul>
          {canWrite && live && (
            <div className="grid grid-cols-2 gap-2 border-t border-mute-100 p-3 sm:grid-cols-[110px_130px_90px_90px_1fr_auto]">
              <select className="input" value={ev.party} onChange={(e) => setEv({ ...ev, party: e.target.value })}><option value="buyer">Buyer</option><option value="orderwise">ORDERWISE</option></select>
              <select className="input" value={ev.event_type} onChange={(e) => setEv({ ...ev, event_type: e.target.value })}>{['counter_offer', 'target_price', 'offer', 'note'].map((t) => <option key={t} value={t}>{fmt.label(t)}</option>)}</select>
              <input className="input num" placeholder="Price $" type="number" step="0.01" value={ev.price_usd} onChange={(e) => setEv({ ...ev, price_usd: e.target.value })} />
              <input className="input num" placeholder="Qty" type="number" value={ev.quantity} onChange={(e) => setEv({ ...ev, quantity: e.target.value })} />
              <input className="input" placeholder="Note" value={ev.note} onChange={(e) => setEv({ ...ev, note: e.target.value })} />
              <button className="btn-secondary" disabled={busy || (!ev.note.trim() && !ev.price_usd)} onClick={async () => { if (await run('add_negotiation_event', { quotation_id: q.id, ...ev }, 'Negotiation event logged')) setEv({ ...ev, price_usd: '', quantity: '', note: '' }); }}>Log</button>
            </div>
          )}
        </Panel>
      </div>

      <ApprovalDecision approval={decide} onClose={() => setDecide(null)} />
      <Modal open={!!buyerResp} title={buyerResp === 'accepted' ? 'Record buyer acceptance' : 'Record buyer rejection'} onClose={() => setBuyerResp(null)}
        footer={<><button className="btn-secondary" onClick={() => setBuyerResp(null)}>Cancel</button><button className={buyerResp === 'accepted' ? 'btn-primary' : 'btn-danger'} disabled={busy || (buyerResp === 'rejected' && !respNote.trim())} onClick={async () => { if (await run('set_quotation_status', { id: q.id, status: buyerResp, note: respNote }, `Quotation ${buyerResp}`)) setBuyerResp(null); }}>Confirm</button></>}>
        <Field label={buyerResp === 'rejected' ? 'Reason (required)' : 'Note'}><textarea className="input h-20 py-1.5" value={respNote} onChange={(e) => setRespNote(e.target.value)} /></Field>
      </Modal>
      <Modal open={revise} title={`Revise ${q.quote_no} → rev ${revisions[0] ? revisions[0].revision_no + 1 : q.revision_no + 1}`} onClose={() => setRevise(false)}
        footer={<><button className="btn-secondary" onClick={() => setRevise(false)}>Cancel</button><button className="btn-primary" disabled={busy || !(newFob > 0)} onClick={async () => { const r = await run<any>('create_quotation', { costing_sheet_id: q.costing_sheet_id, fob_usd: newFob, valid_until: addDays(todayIso(), 30) }, (x: any) => `Revision ${x.revision_no} created — ${x.status.replace('_', ' ')}`); if (r) { setRevise(false); nav(`/quotations/${r.id}`); } }}>Create revision</button></>}>
        <p className="mb-3 text-[12.5px] text-mute">Uses costing v{q.costing_version}. To change cost inputs, create a new costing version on the enquiry first.</p>
        <Field label="New FOB USD / pc"><input className="input num" type="number" step="0.01" value={newFob} onChange={(e) => setNewFob(Number(e.target.value))} /></Field>
        <p className={`mt-2 text-[12.5px] ${revMargin !== null && revMargin < 12 ? 'text-bad' : 'text-mute'}`}>Margin: <span className="num">{fmt.pct(revMargin)}</span>{revMargin !== null && revMargin < 12 && ' — approval will be required'}</p>
      </Modal>
      {convert && <ConvertModal q={q} onClose={() => setConvert(false)} />}
    </>
  );
}

function ConvertModal({ q, onClose }: { q: any; onClose: () => void }) {
  const { run, busy } = useAction();
  const nav = useNavigate();
  const [v, setV] = useState({ buyer_po_no: '', buyer_po_date: todayIso(), ex_factory_date: addDays(q.required_delivery, -30), delivery_date: q.required_delivery, ship_mode: 'sea', season: '', remarks: '' });
  const err: Record<string, string> = {};
  if (!v.buyer_po_no.trim()) err.po = 'Buyer PO number is required';
  if (v.ex_factory_date <= todayIso()) err.exf = 'Ex-factory must be in the future';
  if (v.delivery_date < v.ex_factory_date) err.del = 'Delivery cannot precede ex-factory';
  return (
    <Modal open title={`Convert ${q.quote_no} r${q.revision_no} to a sales order`} onClose={onClose}
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || Object.keys(err).length > 0} onClick={async () => {
        const r = await run<any>('convert_quotation_to_order', { quotation_id: q.id, ...v }, (x: any) => `Sales order ${x.order_no} created and submitted for approval`);
        if (r) nav(`/orders/${r.id}`);
      }}>Create sales order</button></>}>
      <p className="mb-3 text-[12.5px] text-mute">The colour × size matrix is generated from the enquiry ratios at {fmt.usd(q.fob_usd, 2)}/pc; the order specification is taken from costing v{q.costing_version}. The order is submitted for acceptance approval and milestones are planned.</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Buyer PO number" error={err.po}><input className="input" value={v.buyer_po_no} onChange={(e) => setV({ ...v, buyer_po_no: e.target.value })} /></Field>
        <Field label="PO date"><input className="input num" type="date" value={v.buyer_po_date} onChange={(e) => setV({ ...v, buyer_po_date: e.target.value })} /></Field>
        <Field label="Ex-factory date" error={err.exf}><input className="input num" type="date" value={v.ex_factory_date} onChange={(e) => setV({ ...v, ex_factory_date: e.target.value })} /></Field>
        <Field label="Delivery date" error={err.del}><input className="input num" type="date" value={v.delivery_date} onChange={(e) => setV({ ...v, delivery_date: e.target.value })} /></Field>
        <Field label="Ship mode"><select className="input" value={v.ship_mode} onChange={(e) => setV({ ...v, ship_mode: e.target.value })}><option value="sea">Sea</option><option value="air">Air</option><option value="sea_air">Sea-air</option></select></Field>
        <Field label="Season"><input className="input" value={v.season} onChange={(e) => setV({ ...v, season: e.target.value })} placeholder="e.g. SS27" /></Field>
      </div>
    </Modal>
  );
}
