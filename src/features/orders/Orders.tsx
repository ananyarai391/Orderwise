import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import {
  Ban, ClipboardList, Factory, FileText, Gauge, History, Layers, MoreHorizontal, Package, PauseCircle, PlayCircle, Plus, RadioTower,
  Search, Send, ShieldAlert, SlidersHorizontal, Trash2, Truck, Wallet, X,
} from 'lucide-react';
import { useAction, useRow, useRows } from '@/app/hooks';
import { useSession } from '@/app/session';
import { useCrumb } from '@/app/crumbs';
import { DataTable } from '@/components/DataTable';
import { MatrixEditor, type Cell } from '@/components/MatrixEditor';
import { SourceStamp } from '@/components/SourceStamp';
import { Combobox, ConfirmDialog, Empty, Field, Kpi, KpiStrip, Menu, Modal, Notice, PageHeader, Panel, Pill, Segmented, SkeletonRows, StatusPill, Tabs } from '@/components/ui';
import { fmt } from '@/lib/format';
import { addDays, todayIso } from '@/domain/dates';
import { costDefaults, deriveSpec } from '@/api/specs';
import { ApprovalDecision } from '@/features/approvals/Approvals';
import { EscalationThread, RaiseEscalationModal, StatusStepper } from '@/features/monitoring/Escalations';
import { MilestoneTimeline } from '@/features/monitoring/ControlTower';
import { ACTIVE } from '@/features/dashboard/Dashboard';

const QUICK = [
  { value: 'all', label: 'All' }, { value: 'active', label: 'Active' }, { value: 'pending_approval', label: 'Pending approval' }, { value: 'confirmed', label: 'Confirmed' },
  { value: 'in_production', label: 'In production' }, { value: 'on_hold', label: 'On hold' }, { value: 'shipped', label: 'Shipped & closed' }, { value: 'draft', label: 'Draft' }, { value: 'cancelled', label: 'Cancelled' },
];
const matchQuick = (o: any, q: string) => q === 'all' || (q === 'active' ? ACTIVE.includes(o.status) : q === 'shipped' ? ['shipped', 'closed'].includes(o.status) : o.status === q);
const RISK_RANK: Record<string, number> = { none: 0, low: 1, medium: 2, high: 3, critical: 4 };

// ------------------------------------------------------------------ workspace (register or master-detail)
export function OrdersWorkspace() {
  const { id } = useParams();
  return id ? <OrderMasterDetail id={id} /> : <OrderRegister />;
}

function OrderRegister() {
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const { can } = useSession();
  const money = can('orders.view_commercial');
  const { rows, loading, error } = useRows<any>('v_order_summary', { order: [['order_date', 'desc']] });
  const { rows: factories } = useRows<any>('factories', { order: [['code', 'asc']] });
  const quick = sp.get('status') ?? 'all';
  const factory = sp.get('factory');
  const list = useMemo(() => rows.filter((o) => matchQuick(o, quick) && (!factory || o.factory_code === factory)), [rows, quick, factory]);
  const setParam = (k: string, v: string | null) => { const n = new URLSearchParams(sp); if (v && v !== 'all') n.set(k, v); else n.delete(k); setSp(n); };
  return (
    <>
      <PageHeader title="Sales orders" subtitle="The order register. Each order is the central record for its variants, amendments, feasibility, allocation, milestones and risks."
        actions={can('orders.create') && <Link className="btn-primary no-underline hover:no-underline" to="/orders/new"><Plus size={14} />Register buyer PO</Link>} />
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Segmented value={quick} onChange={(v) => setParam('status', v)} options={QUICK.map((q) => ({ ...q, count: rows.filter((o) => matchQuick(o, q.value)).length }))} />
        {factory && <Pill tone="accent">Factory {factory}<button onClick={() => setParam('factory', null)} aria-label="Clear factory filter"><X size={12} /></button></Pill>}
      </div>
      <DataTable rows={list} loading={loading} error={error} onRowClick={(r) => nav(`/orders/${r.id}`)} csvName="sales-orders" exportable={can('orders.export')} maxHeight="calc(100vh - 290px)"
        searchKeys={['order_no', 'buyer_name', 'buyer_po_no', 'style_codes', 'categories', 'factory_code']}
        filters={[
          { key: 'risk', label: 'Risk', options: ['critical', 'high', 'medium', 'low', 'none'].map((s) => ({ value: s, label: s === 'none' ? 'On track' : fmt.label(s) })), match: (r, v) => r.risk_level === v },
          { key: 'factory', label: 'Factory', options: factories.map((f) => ({ value: f.code, label: f.name })), match: (r, v) => r.factory_code === v },
          { key: 'priority', label: 'Priority', options: ['high', 'normal', 'low'].map((p) => ({ value: p, label: fmt.label(p) })), match: (r, v) => r.priority === v },
        ]}
        bulkActions={[]}
        rowActions={[
          { label: 'Open order', icon: <ClipboardList size={14} />, onClick: (r) => nav(`/orders/${r.id}`) },
          { label: 'Assess feasibility', icon: <Gauge size={14} />, onClick: (r) => nav(`/feasibility?order=${r.id}`), hidden: (r) => !can('feasibility.view') || !ACTIVE.includes(r.status) },
          { label: 'Simulate change', icon: <SlidersHorizontal size={14} />, onClick: (r) => nav(`/simulator?order=${r.id}`), hidden: (r) => !can('simulator.view') || !ACTIVE.includes(r.status) },
          { label: 'Factory allocation', icon: <Factory size={14} />, onClick: (r) => nav(`/allocation?order=${r.id}`), hidden: (r) => !can('allocation.view') || !ACTIVE.includes(r.status) },
          { label: 'Control tower', icon: <RadioTower size={14} />, onClick: (r) => nav(`/control-tower?order=${r.id}`), hidden: () => !can('control_tower.view') },
        ]}
        columns={[
          { key: 'order_no', label: 'Order', render: (r) => <><div className="num font-semibold text-ink">{r.order_no}</div><div className="text-[11.5px] text-mute">PO {r.buyer_po_no}{r.version > 1 ? ` · v${r.version}` : ''}</div></> },
          { key: 'buyer_name', label: 'Buyer', render: (r) => <><div>{r.buyer_name}</div><div className="text-[11.5px] text-mute">{r.market}</div></> },
          { key: 'categories', label: 'Product', render: (r) => <><div className="max-w-[200px] truncate">{r.categories}</div><div className="num max-w-[200px] truncate text-[11.5px] text-mute">{r.style_codes}</div></> },
          { key: 'total_qty', label: 'Qty', align: 'right', render: (r) => <span className="num">{fmt.num(r.total_qty)}</span> },
          ...(money ? [
            { key: 'total_value_usd', label: 'Value', align: 'right' as const, value: (r: any) => Number(r.total_value_usd), render: (r: any) => <span className="num">{fmt.usd(r.total_value_usd)}</span> },
            { key: 'est_margin_pct', label: 'Margin', align: 'right' as const, value: (r: any) => Number(r.est_margin_pct), render: (r: any) => <span className={clsx('num', Number(r.est_margin_pct) < 12 && 'text-bad')}>{fmt.pct(r.est_margin_pct)}</span> },
          ] : []),
          { key: 'ex_factory_date', label: 'Ex-factory', render: (r) => <><div className="num">{fmt.date(r.ex_factory_date)}</div>{r.projected_slip_days > 0 && <div className="num text-[11px] text-bad">proj. {fmt.date(r.projected_ex_factory)}</div>}</> },
          { key: 'factory_code', label: 'Factory', render: (r) => r.factory_code ?? <span className="text-mute">—</span> },
          { key: 'priority', label: 'Priority', render: (r) => r.priority === 'high' ? <Pill tone="accent" dot>high</Pill> : <span className="text-[12px] text-mute">{r.priority}</span> },
          { key: 'status', label: 'Status', render: (r) => <StatusPill status={r.status} /> },
          { key: 'risk_level', label: 'Risk', value: (r) => RISK_RANK[r.risk_level], render: (r) => <StatusPill status={r.risk_level} /> },
        ]} />
    </>
  );
}

function OrderMasterDetail({ id }: { id: string }) {
  const nav = useNavigate();
  const { rows, loading } = useRows<any>('v_order_summary', { order: [['order_date', 'desc']] });
  const [q, setQ] = useState('');
  const [quick, setQuick] = useState('active');
  const list = rows.filter((o) => matchQuick(o, quick) && (!q || `${o.order_no} ${o.buyer_name} ${o.buyer_po_no} ${o.categories}`.toLowerCase().includes(q.toLowerCase())));
  return (
    <div className="grid gap-4 2xl:grid-cols-[320px_1fr]">
      <aside className="panel hidden h-[calc(100vh-120px)] flex-col overflow-hidden 2xl:flex" aria-label="Order list">
        <div className="space-y-2 border-b border-mute-100 p-3">
          <div className="flex items-center justify-between"><Link to="/orders" className="text-[13px] font-semibold text-ink">Order register</Link><span className="num text-[11.5px] text-mute">{list.length}</span></div>
          <div className="relative"><Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-mute-300" /><input className="input pl-8" placeholder="Find order…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find order" /></div>
          <select className="input h-7" value={quick} onChange={(e) => setQuick(e.target.value)} aria-label="Status filter">{QUICK.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</select>
        </div>
        <ul className="flex-1 overflow-y-auto">
          {loading && <SkeletonRows rows={8} cols={1} />}
          {list.map((o) => (
            <li key={o.id}>
              <button onClick={() => nav(`/orders/${o.id}`)} className={clsx('w-full border-b border-mute-100 px-3 py-2.5 text-left transition-colors', o.id === id ? 'bg-accent-50 shadow-[inset_3px_0_0_#0E6E86]' : 'hover:bg-canvas-50')}>
                <div className="flex items-center justify-between gap-2"><span className="num text-[13px] font-semibold">{o.order_no}</span><StatusPill status={o.risk_level !== 'none' && ACTIVE.includes(o.status) ? o.risk_level : o.status} /></div>
                <div className="truncate text-[12px] text-ink-600">{o.buyer_name} · {o.categories}</div>
                <div className="num text-[11.5px] text-mute">{fmt.num(o.total_qty)} pcs · ex-fty {fmt.date(o.ex_factory_date)}</div>
              </button>
            </li>
          ))}
        </ul>
      </aside>
      <OrderDetail id={id} />
    </div>
  );
}

// ------------------------------------------------------------------ PO registration
interface Line { style_id: string; price: number; sam?: number; cells: Cell[] }

export function OrderNew() {
  const nav = useNavigate();
  const { run, busy } = useAction();
  const { rows: buyers } = useRows<any>('buyers', { filters: [['status', 'neq', 'inactive']], order: [['name', 'asc']] });
  const { rows: styles } = useRows<any>('styles', { order: [['code', 'asc']] });
  const { rows: cats } = useRows<any>('garment_categories');
  const { rows: colours } = useRows<any>('colours', { order: [['name', 'asc']] });
  const { rows: sizes } = useRows<any>('sizes', { order: [['sort_order', 'asc']] });
  const { rows: terms } = useRows<any>('payment_terms');
  const { rows: params } = useRows<any>('research_parameters');
  const { rows: fx } = useRows<any>('fx_rates', { order: [['as_of', 'desc']], limit: 1 });
  const [h, setH] = useState({ buyer_id: '', buyer_po_no: '', buyer_po_date: todayIso(), ex_factory_date: addDays(todayIso(), 90), delivery_date: addDays(todayIso(), 120), payment_term_code: '', ship_mode: 'sea', destination_port: '', season: '', priority: 'normal', remarks: '' });
  const [lines, setLines] = useState<Line[]>([]);
  const [tried, setTried] = useState(false);
  useCrumb('New order');
  const buyer = buyers.find((b) => b.id === h.buyer_id);
  useEffect(() => { if (buyer) setH((x) => ({ ...x, payment_term_code: buyer.payment_term_code })); }, [buyer]);
  const defaults = fx.length ? costDefaults(params, Number(fx[0].inr_per_unit)) : null;
  const specs = lines.map((l) => {
    const st = styles.find((s) => s.id === l.style_id);
    const cat = st && cats.find((c) => c.code === st.category_code);
    return st && cat && defaults ? deriveSpec(cat, st, l.price, defaults, l.sam) : null;
  });
  const qty = lines.reduce((a, l) => a + l.cells.reduce((s, c) => s + c.quantity, 0), 0);
  const value = lines.reduce((a, l) => a + l.cells.reduce((s, c) => s + c.quantity, 0) * l.price, 0);
  const cost = lines.reduce((a, l, i) => a + l.cells.reduce((s, c) => s + c.quantity, 0) * (specs[i]?.costUsd ?? 0), 0);
  const errs: Record<string, string> = {};
  if (!h.buyer_id) errs.buyer = 'Select a buyer';
  if (!h.buyer_po_no.trim()) errs.po = 'Buyer PO number is required';
  if (h.ex_factory_date <= todayIso()) errs.exf = 'Ex-factory must be in the future';
  if (h.delivery_date < h.ex_factory_date) errs.del = 'Delivery cannot precede ex-factory';
  if (!lines.length) errs.lines = 'Add at least one style';
  if (lines.some((l) => !(l.price > 0))) errs.lines = 'Each style needs a unit price';
  if (lines.length && qty <= 0) errs.lines = 'Enter quantities in the matrix';

  const save = async (submit: boolean) => {
    setTried(true);
    if (Object.keys(errs).length) return;
    const r = await run<any>('save_sales_order', {
      ...h,
      specs: specs.map((s) => s && { ...s, costUsd: undefined, suggestedFob: undefined }),
      variants: lines.flatMap((l) => l.cells.filter((c) => c.quantity > 0).map((c) => ({ style_id: l.style_id, colour_id: c.colour_id, size_code: c.size_code, quantity: c.quantity, unit_price_usd: l.price }))),
    }, (x: any) => `Order ${x.order_no} saved as draft`);
    if (!r) return;
    if (submit) await run('submit_sales_order', { id: r.id }, 'Submitted for approval');
    nav(`/orders/${r.id}`);
  };

  return (
    <>
      <PageHeader title="Register buyer PO" subtitle="Direct PO registration without a prior quotation. Cost per piece uses standard costing for the style; review it on the order’s Costing tab."
        actions={<><button className="btn-secondary" disabled={busy} onClick={() => save(false)}>Save draft</button><button className="btn-primary" disabled={busy} onClick={() => save(true)}><Send size={14} />Save & submit for approval</button></>} />
      <div className="grid gap-4 xl:grid-cols-[1fr_300px]">
        <div className="space-y-4">
          <Panel title="Purchase order" icon={<FileText size={16} />}>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Buyer" error={tried ? errs.buyer : undefined} className="sm:col-span-2">
                <Combobox value={h.buyer_id} onChange={(v) => { setH({ ...h, buyer_id: v }); setLines([]); }} options={buyers.map((b) => ({ value: b.id, label: b.name, hint: `${b.code} · ${b.country}` }))} placeholder="Search buyers…" ariaLabel="Buyer" />
              </Field>
              <Field label="Buyer PO number" error={tried ? errs.po : undefined}><input className="input" value={h.buyer_po_no} onChange={(e) => setH({ ...h, buyer_po_no: e.target.value })} /></Field>
              <Field label="PO date"><input className="input num" type="date" value={h.buyer_po_date} onChange={(e) => setH({ ...h, buyer_po_date: e.target.value })} /></Field>
              <Field label="Ex-factory date" error={tried ? errs.exf : undefined}><input className="input num" type="date" value={h.ex_factory_date} onChange={(e) => setH({ ...h, ex_factory_date: e.target.value })} /></Field>
              <Field label="Delivery date" error={tried ? errs.del : undefined}><input className="input num" type="date" value={h.delivery_date} onChange={(e) => setH({ ...h, delivery_date: e.target.value })} /></Field>
              <Field label="Payment terms"><select className="input" value={h.payment_term_code} onChange={(e) => setH({ ...h, payment_term_code: e.target.value })}>{terms.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></Field>
              <Field label="Ship mode"><select className="input" value={h.ship_mode} onChange={(e) => setH({ ...h, ship_mode: e.target.value })}><option value="sea">Sea</option><option value="air">Air</option><option value="sea_air">Sea-air</option></select></Field>
              <Field label="Destination port"><input className="input" value={h.destination_port} onChange={(e) => setH({ ...h, destination_port: e.target.value })} /></Field>
              <Field label="Season"><input className="input" value={h.season} onChange={(e) => setH({ ...h, season: e.target.value })} /></Field>
              <Field label="Priority"><select className="input" value={h.priority} onChange={(e) => setH({ ...h, priority: e.target.value })}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option></select></Field>
              <Field label="Remarks" className="sm:col-span-2"><input className="input" value={h.remarks} onChange={(e) => setH({ ...h, remarks: e.target.value })} /></Field>
            </div>
          </Panel>
          {lines.map((l, i) => {
            const st = styles.find((s) => s.id === l.style_id);
            const s = specs[i];
            return (
              <Panel key={i} icon={<Layers size={16} />} title={<div className="flex items-center gap-2"><h2 className="num">{st?.code}</h2><span className="text-mute">{st?.name}</span></div>} actions={<button className="btn-ghost btn-sm" onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 size={13} />Remove</button>}>
                <div className="mb-3 grid gap-3 sm:grid-cols-4">
                  <Field label="Unit price USD (FOB)"><input className="input num" type="number" step="0.01" value={l.price || ''} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, price: Number(e.target.value) } : x)))} /></Field>
                  <Field label="SAM (min)" hint={`Style default ${st?.sam ?? '—'}`}><input className="input num" type="number" step="0.1" value={l.sam ?? s?.sam ?? ''} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, sam: Number(e.target.value) || undefined } : x)))} /></Field>
                  <div className="text-[12px]"><span className="label">Standard cost / pc</span><span className="num">{s ? `${fmt.inr(s.cost_per_pc_inr)} = ${fmt.usd(s.costUsd, 2)}` : '—'}</span><div className="text-mute">suggested FOB {s ? fmt.usd(s.suggestedFob, 2) : '—'}</div></div>
                  <div className="text-[12px]"><span className="label">Margin</span><span className={clsx('num text-[15px] font-semibold', s && l.price && (l.price - s.costUsd) / l.price < 0.12 ? 'text-bad' : 'text-ink')}>{s && l.price ? fmt.pct(((l.price - s.costUsd) / l.price) * 100) : '—'}</span></div>
                </div>
                <MatrixEditor cells={l.cells} colours={colours} sizes={sizes} onChange={(cells) => setLines(lines.map((x, j) => (j === i ? { ...x, cells } : x)))} />
              </Panel>
            );
          })}
          <Panel title="Add style" icon={<Plus size={16} />}>
            {!h.buyer_id ? <p className="text-mute">Select a buyer first.</p> : (
              <div className="flex flex-wrap gap-2">
                {styles.filter((s) => s.buyer_id === h.buyer_id && !lines.some((l) => l.style_id === s.id)).map((s) => (
                  <button key={s.id} className="btn-secondary" onClick={() => setLines([...lines, { style_id: s.id, price: 0, cells: [] }])}><Plus size={13} />{s.code} · {s.name}</button>
                ))}
                <span className="self-center text-[12px] text-mute">New styles are created from an enquiry.</span>
              </div>
            )}
            {tried && errs.lines && <div className="mt-2 text-[12px] text-bad">{errs.lines}</div>}
          </Panel>
        </div>
        <Panel title="Order summary" className="h-fit xl:sticky xl:top-0">
          <dl className="kv">
            <dt>Styles</dt><dd>{lines.length}</dd><dt>Quantity</dt><dd className="num">{fmt.num(qty)}</dd><dt>Value</dt><dd className="num">{fmt.usd(value)}</dd>
            <dt>Standard cost</dt><dd className="num">{fmt.usd(cost)}</dd><dt>Margin</dt><dd className="num font-semibold">{value ? fmt.pct(((value - cost) / value) * 100) : '—'}</dd>
            {buyer && <><dt>Credit limit</dt><dd className="num">{fmt.usd(buyer.credit_limit_usd)}</dd></>}
          </dl>
          <p className="mt-3 text-[11.5px] text-mute">On submit the approval rules run: order acceptance (Sales Manager); value above USD 250k and credit-limit breaches (Head of Sales).</p>
        </Panel>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ order detail
type OTab = 'overview' | 'commercial' | 'variants' | 'costing' | 'feas' | 'alloc' | 'milestones' | 'amend' | 'risk' | 'audit';

export function OrderDetail({ id }: { id: string }) {
  const nav = useNavigate();
  const { can, rank, user } = useSession();
  const { run, busy } = useAction();
  const money = can('orders.view_commercial');
  const { row: o, loading } = useRow<any>('v_order_summary', id);
  const { row: so } = useRow<any>('sales_orders', id);
  const { row: buyer } = useRow<any>('v_buyer_summary', o?.buyer_id);
  const { rows: variants } = useRows<any>('v_order_variants', { filters: [['sales_order_id', 'eq', id]] });
  const { rows: specs } = useRows<any>('order_specs', { filters: [['sales_order_id', 'eq', id]] });
  const { rows: styles } = useRows<any>('styles');
  const { rows: colours } = useRows<any>('colours', { order: [['name', 'asc']] });
  const { rows: sizes } = useRows<any>('sizes', { order: [['sort_order', 'asc']] });
  const { rows: docs } = useRows<any>('order_documents', { filters: [['sales_order_id', 'eq', id]], order: [['uploaded_at', 'desc']] });
  const { rows: feas } = useRows<any>('feasibility_assessments', { filters: [['sales_order_id', 'eq', id]], order: [['assessed_at', 'desc']] });
  const { rows: allocs } = useRows<any>('order_allocations', { filters: [['sales_order_id', 'eq', id]], order: [['created_at', 'desc']] });
  const { rows: factories } = useRows<any>('factories');
  const { rows: amends } = useRows<any>('order_amendments', { filters: [['sales_order_id', 'eq', id]], order: [['requested_at', 'desc']] });
  const { rows: approvals } = useRows<any>('v_approval_inbox', { filters: [['link_id', 'eq', id]], order: [['requested_at', 'desc']] }, can('approvals.view'));
  const { rows: risks } = useRows<any>('v_risk_summary', { filters: [['sales_order_id', 'eq', id]], order: [['created_at', 'desc']] });
  const { rows: escs } = useRows<any>('v_escalation_summary', { filters: [['sales_order_id', 'eq', id]], order: [['raised_at', 'desc']] });
  const { rows: audit } = useRows<any>('v_audit', { filters: [['sales_order_id', 'eq', id]], order: [['at', 'desc']], limit: 400 }, can('audit.view'));
  const { rows: materials } = useRows<any>('v_material_position');
  const { rows: payments } = useRows<any>('payment_references', { filters: [['sales_order_id', 'eq', id]] }, can('credit.view'));
  const { row: quote } = useRow<any>('quotations', o?.quotation_id ?? undefined);
  const { rows: comps } = useRows<any>('costing_components', { filters: [['costing_sheet_id', 'eq', quote?.costing_sheet_id]], order: [['sort_order', 'asc']] }, !!quote?.costing_sheet_id);
  const [tab, setTab] = useState<OTab>('overview');
  const [decide, setDecide] = useState<any | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [hold, setHold] = useState(false);
  const [holdNote, setHoldNote] = useState('');
  const [del, setDel] = useState(false);
  const [doc, setDoc] = useState({ doc_type: 'tech_pack', title: '', reference: '', revision: 'A' });
  const [draftCells, setDraftCells] = useState<Record<string, Cell[]> | null>(null);
  const [esc, setEsc] = useState<any | null>(null);
  const [newRisk, setNewRisk] = useState(false);
  const [openThread, setOpenThread] = useState<string | null>(null);
  useCrumb(o?.order_no);
  useEffect(() => { setTab('overview'); setDraftCells(null); }, [id]);

  if (loading) return <div className="panel"><SkeletonRows rows={8} /></div>;
  if (!o) return <div className="panel"><Empty icon={<ShieldAlert size={18} />}>This order doesn’t exist or isn’t assigned to you.</Empty></div>;

  const assigned = can('orders.edit_all') || (can('orders.edit') && (so?.created_by === user?.id || buyer?.account_manager_id === user?.id));
  const pendingAm = amends.find((a) => a.status === 'pending_approval');
  const canDecide = (a: any) => a.status === 'pending' && can('approvals.approve') && rank >= ({ sales_manager: 2, head_of_sales: 3 } as any)[a.required_role] && a.requested_by !== user?.id;
  const liveAlloc = allocs.filter((a) => !['superseded', 'rejected'].includes(a.status));
  const editableDraft = assigned && o.status === 'draft';
  const amendable = ['confirmed', 'in_production', 'on_hold', 'pending_approval'].includes(o.status);
  const styleIds = [...new Set(variants.map((v) => v.style_id))];
  const orderCats = new Set(styles.filter((s) => styleIds.includes(s.id)).map((s) => s.category_code));
  const orderColours = new Set(variants.map((v) => v.colour_id));
  const orderMaterials = materials.filter((m) => orderCats.has(m.category_code) && orderColours.has(m.colour_id));
  const openRisks = risks.filter((r) => r.status !== 'closed');

  const more = [
    ...(can('feasibility.view') && amendable ? [{ label: 'Assess feasibility', icon: <Gauge size={14} />, onClick: () => nav(`/feasibility?order=${o.id}`) }] : []),
    ...(can('allocation.view') && amendable ? [{ label: 'Factory allocation', icon: <Factory size={14} />, onClick: () => nav(`/allocation?order=${o.id}`) }] : []),
    ...(can('control_tower.view') ? [{ label: 'Open in control tower', icon: <RadioTower size={14} />, onClick: () => nav(`/control-tower?order=${o.id}`) }] : []),
    ...(can('orders.edit_all') && ['confirmed', 'in_production'].includes(o.status) ? [{ label: 'Put on hold', icon: <PauseCircle size={14} />, onClick: () => setHold(true) }] : []),
    ...(can('orders.edit_all') && o.status === 'on_hold' ? [{ label: 'Release hold', icon: <PlayCircle size={14} />, onClick: () => run('set_order_hold', { id: o.id, hold: false }, 'Order released from hold') }] : []),
    ...(assigned && amendable && !pendingAm ? ['divider' as const, { label: 'Request cancellation', icon: <Ban size={14} />, danger: true, onClick: () => setCancelOpen(true) }] : []),
    ...(can('orders.delete') && assigned && o.status === 'draft' ? ['divider' as const, { label: 'Delete draft', icon: <Trash2 size={14} />, danger: true, onClick: () => setDel(true) }] : []),
  ];

  const tabs: { key: OTab; label: string; count?: number }[] = [
    { key: 'overview', label: 'Overview' },
    { key: 'commercial', label: 'Buyer & commercial' },
    { key: 'variants', label: 'Style & variants' },
    ...(money ? [{ key: 'costing' as OTab, label: 'Costing' }] : []),
    ...(can('feasibility.view') ? [{ key: 'feas' as OTab, label: 'Feasibility', count: feas.length }] : []),
    { key: 'alloc', label: 'Factory allocation', count: liveAlloc.length },
    { key: 'milestones', label: 'Milestones' },
    { key: 'amend', label: 'Amendments', count: amends.length },
    { key: 'risk', label: 'Risk & communication', count: openRisks.length + escs.filter((e) => e.status !== 'resolved').length },
    ...(can('audit.view') ? [{ key: 'audit' as OTab, label: 'Audit history', count: audit.length }] : []),
  ];

  return (
    <div className="min-w-0">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="num text-[20px]">{o.order_no}</h1><span className="text-[13px] text-mute">v{o.version}</span>
            <StatusPill status={o.status} />{ACTIVE.includes(o.status) && <StatusPill status={o.risk_level} label={o.risk_level === 'none' ? 'on track' : `${o.risk_level} risk`} />}
            {o.priority === 'high' && <Pill tone="accent" dot>high priority</Pill>}
          </div>
          <div className="mt-1 text-[13px] text-mute">
            {can('buyers.view') ? <Link to={`/buyers/${o.buyer_id}`}>{o.buyer_name}</Link> : o.buyer_name} · PO {o.buyer_po_no} · {o.categories} · {o.season || 'no season'} · {o.ship_mode} to {o.destination_port || '—'}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {editableDraft && <button className="btn-primary" disabled={busy} onClick={() => run('submit_sales_order', { id: o.id }, 'Submitted for approval')}><Send size={14} />Submit for approval</button>}
          {assigned && amendable && can('simulator.view') && <button className="btn-secondary" disabled={!!pendingAm} title={pendingAm ? 'An amendment is already awaiting approval' : ''} onClick={() => nav(`/simulator?order=${o.id}`)}><SlidersHorizontal size={14} />Change / amend</button>}
          {can('escalations.create') && o.status !== 'cancelled' && <button className="btn-secondary" onClick={() => setEsc({})}><ShieldAlert size={14} />Escalate</button>}
          {more.length > 0 && <Menu trigger={() => <button className="btn-secondary px-2" aria-label="More actions"><MoreHorizontal size={16} /></button>} items={more} />}
        </div>
      </div>

      {!assigned && can('orders.edit') && ACTIVE.includes(o.status) && <Notice className="mb-3">You can view this order. Changes are limited to orders you created or for buyers you manage.</Notice>}
      {o.status === 'cancelled' && <Notice tone="bad" className="mb-3">Cancelled{amends.find((a) => a.amendment_type === 'cancellation') ? ` — ${amends.find((a) => a.amendment_type === 'cancellation').reason}` : ''}.</Notice>}
      {approvals.filter((a) => a.status === 'pending').map((a) => (
        <Notice key={a.id} tone="warn" className="mb-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span><b>Awaiting {fmt.label(a.required_role)}:</b> {a.summary}</span>
            {canDecide(a) ? <button className="btn-primary btn-sm" onClick={() => setDecide(a)}>Review & decide</button> : <span className="text-[11.5px]">{a.requested_by === user?.id ? 'Your request' : `Needs ${fmt.label(a.required_role)}`}</span>}
          </div>
        </Notice>
      ))}

      <KpiStrip>
        <Kpi label="Quantity" value={fmt.num(o.total_qty)} sub={`${variants.length} colour/size variants`} />
        {money ? <Kpi label="Order value" value={fmt.usd(o.total_value_usd)} sub={`est. cost ${fmt.usd(o.est_cost_usd)}`} /> : <Kpi label="Styles" value={styleIds.length} sub={o.style_codes} />}
        {money ? <Kpi label="Margin" value={fmt.pct(o.est_margin_pct)} tone={Number(o.est_margin_pct) < 12 ? 'bad' : undefined} sub="incl. commission" /> : <Kpi label="Delivery" value={fmt.date(o.delivery_date)} sub={o.destination_port} />}
        <Kpi label="Ex-factory" value={fmt.date(o.ex_factory_date)} sub={o.projected_slip_days > 0 ? `projected ${fmt.date(o.projected_ex_factory)} (+${o.projected_slip_days} d)` : `${o.days_to_ex_factory} days`} tone={o.projected_slip_days > 0 ? 'bad' : undefined} />
        <Kpi label="Factory" value={o.factory_code ?? '—'} sub={o.factory_name ?? 'not allocated'} />
        <Kpi label="Progress" value={`${o.milestones_done ?? 0}/${o.milestones_total ?? 0}`} sub={o.next_milestone ? `next: ${o.next_milestone}` : 'milestones'} />
      </KpiStrip>

      <div className="mt-4">
        <Tabs value={tab} onChange={setTab} tabs={tabs} />

        {tab === 'overview' && (
          <div className="grid gap-4 xl:grid-cols-3">
            <Panel title="Latest feasibility" icon={<Gauge size={16} />} className="xl:col-span-1">
              {feas[0] ? <>
                <div className="mb-2 flex flex-wrap items-center gap-2"><StatusPill status={feas[0].overall_status} /><span className="font-semibold">{fmt.label(feas[0].recommendation)}</span>{feas[0].is_stale && <Pill tone="warn">order changed since</Pill>}</div>
                <ul className="space-y-1 text-[12.5px] text-ink-600">{(feas[0].recommendation_detail?.reasons ?? []).slice(0, 4).map((r: string, i: number) => <li key={i}>• {r}</li>)}</ul>
                <p className="mt-2 text-[12px] text-mute">On-time probability {fmt.prob(feas[0].on_time_probability)} · {fmt.dateTime(feas[0].assessed_at)}{feas[0].decision ? ` · decision: ${fmt.label(feas[0].decision)}` : ''}</p>
              </> : <p className="text-[13px] text-mute">Not assessed yet.</p>}
              {can('feasibility.view') && amendable && <Link className="mt-2 inline-block text-[12.5px] font-medium" to={`/feasibility?order=${o.id}`}>Run assessment →</Link>}
            </Panel>
            <Panel title="Materials" icon={<Package size={16} />} className="xl:col-span-1" bodyClass="p-0" note="Fabric for this order's colours">
              {orderMaterials.length ? <div className="overflow-x-auto"><table className="tbl"><thead><tr><th>Fabric</th><th className="text-right">Free stock</th><th className="text-right">On order</th><th>Next ETA</th></tr></thead>
                <tbody>{orderMaterials.map((m) => <tr key={m.id}><td className="text-[12.5px]">{m.colour_name}<div className="num text-[11px] text-mute">{m.code}</div></td><td className="num text-right">{fmt.num(m.free_stock)} {m.uom}</td><td className="num text-right">{fmt.num(m.incoming_qty)}</td><td className="num text-[12px]">{fmt.date(m.next_eta)}</td></tr>)}</tbody></table></div>
                : <Empty>No material records for this order.</Empty>}
              <div className="border-t border-mute-100 px-4 py-2"><SourceStamp source={['INV', 'PROC']} /></div>
            </Panel>
            <Panel title="Open risks & escalations" icon={<ShieldAlert size={16} />} className="xl:col-span-1" bodyClass="p-0">
              {openRisks.map((r) => <div key={r.id} className="flex items-center justify-between gap-2 border-b border-mute-100 px-4 py-2.5"><span className="text-[13px]">{r.title}</span><StatusPill status={r.severity} /></div>)}
              {escs.filter((e) => e.status !== 'resolved').map((e) => <button key={e.id} onClick={() => { setTab('risk'); setOpenThread(e.id); }} className="flex w-full items-center justify-between gap-2 border-b border-mute-100 px-4 py-2.5 text-left hover:bg-canvas-50"><span className="text-[13px]"><span className="num">{e.esc_no}</span> → {e.to_department}</span><StatusPill status={e.status} /></button>)}
              {!openRisks.length && !escs.some((e) => e.status !== 'resolved') && <Empty>None open.</Empty>}
            </Panel>
          </div>
        )}

        {tab === 'commercial' && (
          <div className="grid gap-4 xl:grid-cols-3">
            <Panel title="Commercial terms" icon={<FileText size={16} />}>
              <dl className="kv">
                <dt>Buyer</dt><dd>{o.buyer_name}</dd><dt>Buyer PO</dt><dd className="num">{o.buyer_po_no} · {fmt.date(o.buyer_po_date)}</dd><dt>Order date</dt><dd className="num">{fmt.date(o.order_date)}</dd>
                <dt>Incoterm</dt><dd>FOB · {o.destination_port || '—'}</dd><dt>Ship mode</dt><dd>{fmt.label(o.ship_mode)}</dd><dt>Delivery</dt><dd className="num">{fmt.date(o.delivery_date)}</dd>
                <dt>Payment terms</dt><dd>{buyer?.payment_term_name ?? o.payment_term_code}</dd><dt>Season</dt><dd>{o.season || '—'}</dd><dt>Priority</dt><dd>{fmt.label(o.priority)}</dd>
                {o.quotation_id && <><dt>Quotation</dt><dd>{can('quotations.view') ? <Link to={`/quotations/${o.quotation_id}`}>View quotation</Link> : 'Linked'}</dd></>}
              </dl>
            </Panel>
            {can('credit.view') && buyer && (
              <Panel title="Finance status" icon={<Wallet size={16} />} note={<SourceStamp source="FIN" />}>
                <dl className="kv">
                  <dt>Credit status</dt><dd><StatusPill status={buyer.credit_status} label={String(buyer.credit_status ?? '').toUpperCase()} /></dd>
                  <dt>Credit limit</dt><dd className="num">{fmt.usd(buyer.fin_credit_limit_usd ?? buyer.credit_limit_usd)}</dd>
                  <dt>Exposure</dt><dd className="num">{fmt.usd(buyer.exposure_usd)}</dd>
                  <dt>Headroom</dt><dd className={clsx('num', Number(buyer.headroom_usd) < 0 && 'text-bad')}>{fmt.usd(buyer.headroom_usd)}</dd>
                  <dt>Overdue</dt><dd className={clsx('num', Number(buyer.overdue_usd) > 0 && 'text-bad')}>{fmt.usd(buyer.overdue_usd)}</dd>
                </dl>
                {payments.length > 0 && <div className="mt-3 border-t border-mute-100 pt-3 text-[12.5px]">{payments.map((p) => <div key={p.id} className="flex justify-between"><span className="num">{p.invoice_no}</span><span className="num">{fmt.usd(p.amount_usd)} <StatusPill status={p.status} /></span></div>)}</div>}
              </Panel>
            )}
            <Panel title="Documents" icon={<FileText size={16} />} bodyClass="p-0">
              <ul className="divide-y divide-mute-100">{docs.map((d) => <li key={d.id} className="flex items-center justify-between gap-2 px-4 py-2.5 text-[13px]"><span><span className="font-medium">{d.title}</span><span className="block text-[11.5px] text-mute">{fmt.label(d.doc_type)} · {d.reference} · rev {d.revision}</span></span><span className="num text-[11.5px] text-mute">{fmt.date(d.uploaded_at)}</span></li>)}</ul>
              {!docs.length && <Empty>No documents.</Empty>}
              {assigned && o.status !== 'cancelled' && (
                <div className="grid gap-2 border-t border-mute-100 p-3 sm:grid-cols-2">
                  <select className="input" value={doc.doc_type} onChange={(e) => setDoc({ ...doc, doc_type: e.target.value })} aria-label="Document type">{['tech_pack', 'size_spec', 'lab_dip', 'approval', 'packing_list', 'other'].map((t) => <option key={t} value={t}>{fmt.label(t)}</option>)}</select>
                  <input className="input" placeholder="Title" value={doc.title} onChange={(e) => setDoc({ ...doc, title: e.target.value })} aria-label="Title" />
                  <input className="input" placeholder="Reference" value={doc.reference} onChange={(e) => setDoc({ ...doc, reference: e.target.value })} aria-label="Reference" />
                  <button className="btn-secondary" disabled={busy || !doc.title.trim()} onClick={async () => { if (await run('add_order_document', { sales_order_id: o.id, ...doc }, 'Document recorded')) setDoc({ ...doc, title: '', reference: '' }); }}><Plus size={13} />Add document</button>
                </div>
              )}
            </Panel>
          </div>
        )}

        {tab === 'variants' && (
          <div className="space-y-4">
            {styleIds.map((sid) => {
              const st = styles.find((s) => s.id === sid);
              const cells = (draftCells?.[sid]) ?? variants.filter((v) => v.style_id === sid).map((v) => ({ colour_id: v.colour_id, size_code: v.size_code, quantity: Number(v.quantity) }));
              const price = Number(variants.find((v) => v.style_id === sid)?.unit_price_usd ?? 0);
              return (
                <Panel key={sid} icon={<Layers size={16} />} title={<span><span className="num">{st?.code}</span> · {st?.name}</span>} note={`${money ? `FOB ${fmt.usd(price, 2)} per piece · ` : ''}${cells.filter((c) => c.quantity > 0).length} colour/size variants`}>
                  <MatrixEditor cells={cells} colours={colours} sizes={sizes} readOnly={!editableDraft} onChange={(c) => setDraftCells({ ...(draftCells ?? {}), [sid]: c })} />
                </Panel>
              );
            })}
            {editableDraft && draftCells && <div className="flex gap-2"><button className="btn-primary" disabled={busy} onClick={async () => {
              const all = styleIds.flatMap((sid) => ((draftCells[sid]) ?? variants.filter((v) => v.style_id === sid).map((v) => ({ colour_id: v.colour_id, size_code: v.size_code, quantity: Number(v.quantity) })))
                .filter((c) => c.quantity > 0).map((c) => ({ style_id: sid, ...c, unit_price_usd: Number(variants.find((v) => v.style_id === sid)?.unit_price_usd) })));
              if (await run('save_sales_order', { id: o.id, buyer_po_no: o.buyer_po_no, ex_factory_date: o.ex_factory_date, delivery_date: o.delivery_date, variants: all }, 'Quantities saved')) setDraftCells(null);
            }}>Save quantities</button><button className="btn-ghost" onClick={() => setDraftCells(null)}>Discard changes</button></div>}
            {!editableDraft && o.status !== 'cancelled' && <p className="text-[12px] text-mute">Quantities on submitted orders change only through an approved amendment.</p>}
          </div>
        )}

        {tab === 'costing' && money && (
          <div className="grid gap-4 xl:grid-cols-2">
            <Panel title="Order specification" icon={<Layers size={16} />} note="Drives consumption, capacity and cost" bodyClass="p-0 overflow-x-auto">
              <table className="tbl"><thead><tr><th>Style</th><th className="text-right">SAM</th><th className="text-right">GSM</th><th className="text-right">Fabric / pc</th><th className="text-right">CM ₹</th><th className="text-right">Cost / pc ₹</th></tr></thead>
                <tbody>{specs.map((s) => <tr key={s.id}><td className="num">{styles.find((x) => x.id === s.style_id)?.code}</td><td className="num text-right">{s.sam}</td><td className="num text-right">{s.gsm ?? '—'}</td><td className="num text-right">{Number(s.fabric_per_pc).toFixed(3)} {s.fabric_uom}</td><td className="num text-right">{Number(s.cm_cost_inr).toFixed(2)}</td><td className="num text-right font-semibold">{Number(s.cost_per_pc_inr).toFixed(2)}</td></tr>)}</tbody></table>
            </Panel>
            <Panel title="Cost breakdown" icon={<Wallet size={16} />} note={quote ? `From quotation costing (FOB ${fmt.usd(quote.fob_usd, 2)}, margin ${fmt.pct(quote.margin_pct)})` : 'Standard costing for a directly registered PO'} bodyClass="p-0">
              {comps.length ? <table className="tbl"><tbody>{comps.map((c) => <tr key={c.id}><td><div>{c.description}</div><div className="text-[11px] text-mute">{c.component_type} · {Number(c.qty_per_pc)} {c.uom} × ₹{Number(c.rate_inr)}{Number(c.wastage_pct) ? ` + ${c.wastage_pct}%` : ''}</div></td><td className="num text-right">₹{Number(c.amount_inr).toFixed(2)}</td></tr>)}</tbody></table>
                : <dl className="kv p-4">{specs.map((s) => <><dt key={`a${s.id}`}>Fabric</dt><dd key={`b${s.id}`} className="num">₹{(Number(s.fabric_per_pc) * Number(s.fabric_rate_inr)).toFixed(2)}</dd><dt key={`c${s.id}`}>Trims & packing</dt><dd key={`d${s.id}`} className="num">₹{Number(s.trims_cost_inr).toFixed(2)}</dd><dt key={`e${s.id}`}>CM labour</dt><dd key={`f${s.id}`} className="num">₹{Number(s.cm_cost_inr).toFixed(2)}</dd><dt key={`g${s.id}`}>Total incl. overheads</dt><dd key={`h${s.id}`} className="num font-semibold">₹{Number(s.cost_per_pc_inr).toFixed(2)}</dd></>)}</dl>}
            </Panel>
          </div>
        )}

        {tab === 'feas' && (
          <DataTable rows={feas} empty="No assessments yet." toolbar={amendable && <Link className="btn-secondary btn-sm no-underline hover:no-underline" to={`/feasibility?order=${o.id}`}><Gauge size={13} />Assess now</Link>} columns={[
            { key: 'assessed_at', label: 'Assessed', render: (r) => <span className="num">{fmt.dateTime(r.assessed_at)}</span> },
            { key: 'order_version', label: 'Order', render: (r) => <span className="num">v{r.order_version}</span> },
            { key: 'factory_id', label: 'Factory', render: (r) => factories.find((f) => f.id === r.factory_id)?.code ?? '—' },
            { key: 'overall_status', label: 'Overall', render: (r) => <StatusPill status={r.overall_status} /> },
            { key: 'recommendation', label: 'Recommendation', render: (r) => <><span className="font-medium">{fmt.label(r.recommendation)}</span><div className="text-[11.5px] text-mute">{(r.recommendation_detail?.reasons ?? [])[0]}</div></> },
            { key: 'on_time_probability', label: 'On-time', align: 'right', render: (r) => <span className="num">{fmt.prob(r.on_time_probability)}</span> },
            { key: 'decision', label: 'Decision', render: (r) => r.decision ? <span>{fmt.label(r.decision)} <span className="text-[11.5px] text-mute">“{r.decision_note}”</span></span> : '—' },
            { key: 'is_stale', label: '', render: (r) => r.is_stale ? <Pill tone="warn">superseded</Pill> : <Pill tone="ok">current</Pill> },
          ]} />
        )}

        {tab === 'alloc' && (
          <DataTable rows={allocs.map((a) => ({ ...a, factory: factories.find((f) => f.id === a.factory_id)?.name }))} empty="No allocation proposals yet."
            toolbar={can('allocation.view') && amendable && <Link className="btn-secondary btn-sm no-underline hover:no-underline" to={`/allocation?order=${o.id}`}><Factory size={13} />Open allocation</Link>} columns={[
            { key: 'created_at', label: 'Created', render: (r) => <span className="num">{fmt.dateTime(r.created_at)}</span> },
            { key: 'factory', label: 'Factory' },
            { key: 'quantity', label: 'Qty', align: 'right', render: (r) => <span className="num">{fmt.num(r.quantity)}</span> },
            { key: 'sah', label: 'SAH', align: 'right', render: (r) => <span className="num">{fmt.num(r.sah)}</span> },
            { key: 'is_recommended', label: 'Basis', render: (r) => r.is_recommended ? 'Recommendation' : <span className="text-warn">Override: {r.override_reason}</span> },
            { key: 'status', label: 'Status', render: (r) => <StatusPill status={r.status} /> },
          ]} />
        )}

        {tab === 'milestones' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-lg border border-mute-200 bg-surface px-4 py-2.5">
              <span className="text-[12px] font-medium text-ink-600">Department updates</span><SourceStamp source={['PROC', 'PROD', 'QA', 'WHL']} />
            </div>
            <MilestoneTimeline orderId={o.id} />
          </div>
        )}

        {tab === 'amend' && (
          <div className="space-y-3">
            {assigned && amendable && !pendingAm && can('simulator.view') && <button className="btn-secondary" onClick={() => nav(`/simulator?order=${o.id}`)}><SlidersHorizontal size={14} />New amendment via change simulator</button>}
            {amends.map((a) => {
              const ap = approvals.find((x) => x.entity_type === 'amendment' && x.entity_id === a.id && x.status === 'pending');
              const imp = a.impact ?? {};
              return (
                <Panel key={a.id} icon={<History size={16} />} title={<div className="flex flex-wrap items-center gap-2"><span className="num font-semibold">{a.amendment_no}</span><span>{fmt.label(a.amendment_type)}</span><StatusPill status={a.status} /></div>}
                  note={`${a.reason}${a.buyer_reference ? ` · buyer ref ${a.buyer_reference}` : ''} · requested ${fmt.dateTime(a.requested_at)}${a.applied_version ? ` · applied as v${a.applied_version}` : ''}`}
                  actions={ap && (canDecide(ap) ? <button className="btn-primary btn-sm" onClick={() => setDecide(ap)}>Review & decide</button> : <span className="text-[11.5px] text-mute">Awaiting {fmt.label(ap.required_role)}</span>)}>
                  {imp.before && imp.after ? (
                    <table className="tbl max-w-2xl"><thead><tr><th>Impact</th><th className="text-right">Before</th><th className="text-right">After</th></tr></thead>
                      <tbody>{([['Quantity', 'totalQty', fmt.num], ...(money ? [['Value', 'valueUsd', (x: any) => fmt.usd(x)], ['Margin', 'marginPct', (x: any) => fmt.pct(x)]] : []), ['Production hours', 'sah', fmt.num], ['Slack days', 'slackDays', (x: any) => x ?? '—'], ['On-time probability', 'onTimeProbability', fmt.prob], ['Ex-factory', 'exFactoryDate', fmt.date]] as any[]).map(([l, k, f]) => (
                        <tr key={k}><td>{l}</td><td className="num text-right">{f(imp.before[k])}</td><td className={clsx('num text-right', JSON.stringify(imp.before[k]) !== JSON.stringify(imp.after[k]) && 'font-semibold text-accent')}>{f(imp.after[k])}</td></tr>))}</tbody></table>
                  ) : <p className="text-[12.5px] text-mute">{imp.note ?? 'No impact snapshot recorded.'}</p>}
                </Panel>
              );
            })}
            {!amends.length && <div className="panel"><Empty>No amendments.</Empty></div>}
          </div>
        )}

        {tab === 'risk' && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {can('risks.create') && o.status !== 'cancelled' && <button className="btn-secondary" onClick={() => setNewRisk(true)}><Plus size={14} />Raise risk</button>}
              {can('escalations.create') && o.status !== 'cancelled' && <button className="btn-secondary" onClick={() => setEsc({})}><ShieldAlert size={14} />Escalate to a department</button>}
            </div>
            <RiskTable risks={risks} onEscalate={can('escalations.create') ? (r) => setEsc({ risk: r }) : undefined} />
            <Panel title="Department communication" icon={<Truck size={16} />} note="Full two-way history of escalations on this order" bodyClass="p-0">
              {escs.length ? <ul className="divide-y divide-mute-100">{escs.map((e) => (
                <li key={e.id}>
                  <button className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-3 text-left hover:bg-canvas-50" onClick={() => setOpenThread(openThread === e.id ? null : e.id)} aria-expanded={openThread === e.id}>
                    <span className="min-w-0"><span className="num font-semibold">{e.esc_no}</span> → {e.department_name} · <span className="text-ink-600">{e.reason}</span>
                      <span className="block text-[11.5px] text-mute">Owner {e.owner_name} · expected {fmt.date(e.expected_resolution_date)} · {e.messages} message(s)</span></span>
                    <span className="flex items-center gap-2"><StatusPill status={e.severity} /><StatusPill status={e.status} /></span>
                  </button>
                  {openThread === e.id && <div className="space-y-3 border-t border-mute-100 bg-canvas-50 px-4 py-3"><StatusStepper e={e} /><EscalationThread e={e} compact /></div>}
                </li>
              ))}</ul> : <Empty>No escalations on this order.</Empty>}
            </Panel>
          </div>
        )}

        {tab === 'audit' && <AuditTable rows={audit} />}
      </div>

      <ApprovalDecision approval={decide} onClose={() => setDecide(null)} />
      {esc && <RaiseEscalationModal orderId={o.id} risk={esc.risk} onClose={() => setEsc(null)} />}
      {newRisk && <RaiseRiskModal orderId={o.id} onClose={() => setNewRisk(false)} />}
      <ConfirmDialog open={del} title={`Delete draft ${o.order_no}?`} danger confirmLabel="Delete draft" busy={busy} onClose={() => setDel(false)}
        message="The draft order and its quantities will be permanently removed. Submitted orders cannot be deleted."
        onConfirm={async () => { if (await run('delete_draft_order', { id: o.id }, 'Draft deleted')) { setDel(false); nav('/orders'); } }} />
      <Modal open={cancelOpen} title={`Request cancellation of ${o.order_no}`} onClose={() => setCancelOpen(false)}
        footer={<><button className="btn-secondary" onClick={() => setCancelOpen(false)}>Back</button><button className="btn-danger" disabled={busy || !cancelReason.trim()} onClick={async () => { if (await run('request_amendment', { sales_order_id: o.id, amendment_type: 'cancellation', reason: cancelReason, changes: {} }, 'Cancellation requested — awaiting Head of Sales')) setCancelOpen(false); }}>Request cancellation</button></>}>
        <p className="mb-3 text-[12.5px] text-ink-600">Cancellation needs Head of Sales approval. On approval the order is cancelled, PPC is notified, milestones are closed and factory capacity is released.</p>
        <Field label="Reason (required)"><textarea className="input h-20 py-1.5" value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} /></Field>
      </Modal>
      <Modal open={hold} title={`Put ${o.order_no} on hold`} onClose={() => setHold(false)}
        footer={<><button className="btn-secondary" onClick={() => setHold(false)}>Back</button><button className="btn-danger" disabled={busy || !holdNote.trim()} onClick={async () => { if (await run('set_order_hold', { id: o.id, hold: true, note: holdNote }, 'Order on hold')) setHold(false); }}>Put on hold</button></>}>
        <Field label="Reason (required)"><input className="input" value={holdNote} onChange={(e) => setHoldNote(e.target.value)} /></Field>
      </Modal>
    </div>
  );
}

export function RiskTable({ risks, onEscalate }: { risks: any[]; onEscalate?: (r: any) => void }) {
  const { can } = useSession();
  const { run, busy } = useAction();
  const [mit, setMit] = useState<any | null>(null);
  const [close, setClose] = useState<any | null>(null);
  const [v, setV] = useState({ action: '', owner_name: '', due_date: addDays(todayIso(), 3), note: '' });
  const { rows: mitigations } = useRows<any>('risk_mitigations', { filters: [['risk_id', 'in', risks.map((r) => r.id)]] }, risks.length > 0);
  const canResolve = can('risks.resolve');
  return (
    <>
      <DataTable rows={risks} empty="No risks recorded." title="Risks" rowActions={canResolve || onEscalate ? [
        ...(onEscalate ? [{ label: 'Escalate', icon: <ShieldAlert size={14} />, onClick: (r: any) => onEscalate(r), hidden: (r: any) => r.status === 'closed' }] : []),
        ...(canResolve ? [
          { label: 'Add mitigation', icon: <Plus size={14} />, onClick: (r: any) => setMit(r), hidden: (r: any) => r.status === 'closed' },
          { label: 'Close risk', icon: <Ban size={14} />, onClick: (r: any) => setClose(r), hidden: (r: any) => r.status === 'closed' },
        ] : []),
      ] : undefined} columns={[
        { key: 'risk_no', label: 'Risk', render: (r) => <><div className="num font-medium">{r.risk_no}</div><div className="text-[11px] text-mute">{r.detected_by === 'rule' ? `rule ${r.rule_code}` : 'raised manually'}</div></> },
        { key: 'title', label: 'Description', render: (r) => <><div className="font-medium">{r.title}</div><div className="text-[12px] text-mute">{r.description}</div>{mitigations.filter((m) => m.risk_id === r.id).map((m) => <div key={m.id} className="mt-0.5 flex items-center gap-1.5 text-[11.5px]">↳ {m.action} — {m.owner_name} {m.due_date ? `by ${fmt.date(m.due_date)}` : ''} <StatusPill status={m.status === 'done' ? 'done' : 'open'} />{m.status !== 'done' && canResolve && <button className="text-[11px] font-medium text-accent hover:underline" onClick={() => run('complete_mitigation', { id: m.id }, 'Mitigation completed')}>mark done</button>}</div>)}</> },
        { key: 'category', label: 'Category', render: (r) => fmt.label(r.category) },
        { key: 'severity', label: 'Severity', value: (r) => ({ low: 1, medium: 2, high: 3, critical: 4 } as any)[r.severity], render: (r) => <StatusPill status={r.severity} /> },
        { key: 'impact_days', label: 'Impact', align: 'right', render: (r) => <span className="num">{r.impact_days ? `${r.impact_days} d` : '—'}{Number(r.impact_value_usd) && can('orders.view_commercial') ? <div className="text-[11px] text-mute">{fmt.usd(r.impact_value_usd)} penalty</div> : null}</span> },
        { key: 'status', label: 'Status', render: (r) => <StatusPill status={r.status} /> },
      ]} />
      <Modal open={!!mit} title={`Mitigation for ${mit?.risk_no}`} onClose={() => setMit(null)}
        footer={<><button className="btn-secondary" onClick={() => setMit(null)}>Cancel</button><button className="btn-primary" disabled={busy || !v.action.trim()} onClick={async () => { if (await run('add_mitigation', { risk_id: mit.id, ...v }, 'Mitigation added')) setMit(null); }}>Add mitigation</button></>}>
        <div className="grid gap-3"><Field label="Action"><input className="input" value={v.action} onChange={(e) => setV({ ...v, action: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3"><Field label="Owner"><input className="input" value={v.owner_name} onChange={(e) => setV({ ...v, owner_name: e.target.value })} /></Field><Field label="Due"><input className="input num" type="date" value={v.due_date} onChange={(e) => setV({ ...v, due_date: e.target.value })} /></Field></div></div>
      </Modal>
      <Modal open={!!close} title={`Close ${close?.risk_no}`} onClose={() => setClose(null)}
        footer={<><button className="btn-secondary" onClick={() => setClose(null)}>Cancel</button><button className="btn-primary" disabled={busy || !v.note.trim()} onClick={async () => { if (await run('update_risk', { id: close.id, status: 'closed', note: v.note }, 'Risk closed')) setClose(null); }}>Close risk</button></>}>
        <Field label="Closure note (required)"><textarea className="input h-20 py-1.5" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} /></Field>
      </Modal>
    </>
  );
}

export function RaiseRiskModal({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const { run, busy } = useAction();
  const [v, setV] = useState({ category: 'production', title: '', description: '', severity: 'medium', probability: 0.5, impact_days: 0, impact_value_usd: 0 });
  return (
    <Modal open title="Raise risk" onClose={onClose} footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !v.title.trim()} onClick={async () => { if (await run('raise_risk', { sales_order_id: orderId, ...v, detected_by: 'user' }, 'Risk raised')) onClose(); }}>Raise risk</button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Title" className="col-span-2"><input className="input" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} /></Field>
        <Field label="Category"><select className="input" value={v.category} onChange={(e) => setV({ ...v, category: e.target.value })}>{['material', 'capacity', 'production', 'quality', 'logistics', 'credit', 'buyer_change', 'other'].map((c) => <option key={c} value={c}>{fmt.label(c)}</option>)}</select></Field>
        <Field label="Severity"><select className="input" value={v.severity} onChange={(e) => setV({ ...v, severity: e.target.value })}>{['low', 'medium', 'high', 'critical'].map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Probability (0–1)"><input className="input num" type="number" step="0.1" min={0} max={1} value={v.probability} onChange={(e) => setV({ ...v, probability: Number(e.target.value) })} /></Field>
        <Field label="Impact (days)"><input className="input num" type="number" value={v.impact_days} onChange={(e) => setV({ ...v, impact_days: Number(e.target.value) })} /></Field>
        <Field label="Description" className="col-span-2"><textarea className="input h-16 py-1.5" value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

export function AuditTable({ rows, loading, csv = true }: { rows: any[]; loading?: boolean; csv?: boolean }) {
  const { can } = useSession();
  const [open, setOpen] = useState<any | null>(null);
  const changed = (r: any) => (r?.changed_fields ?? (r?.action === 'insert' ? Object.keys(r.new_data ?? {}) : Object.keys(r?.old_data ?? {}))) as string[];
  return (
    <>
      <DataTable rows={rows} loading={loading} csvName="audit-log" exportable={csv && can('audit.export')} dense onRowClick={setOpen} maxHeight="calc(100vh - 300px)"
        searchKeys={['table_name', 'action', 'actor_name', 'actor_role', 'context', 'entity_label']} columns={[
          { key: 'at', label: 'When', render: (r) => <span className="num">{fmt.dateTime(r.at)}</span> },
          { key: 'actor_name', label: 'User', render: (r) => <><div>{r.actor_name ?? <span className="text-mute">System</span>}</div>{r.actor_role && <div className="text-[11px] text-mute">{r.actor_role}</div>}</> },
          { key: 'context', label: 'Action', render: (r) => <span className="text-[12px]">{r.context ? String(r.context).split(' > ').map((x: string) => fmt.label(x)).join(' › ') : '—'}</span> },
          { key: 'table_name', label: 'Record', render: (r) => <>{fmt.label(r.table_name)} {r.entity_label && <span className="num text-mute">{r.entity_label}</span>}</> },
          { key: 'action', label: 'Change', render: (r) => <StatusPill status={r.action === 'insert' ? 'new' : r.action === 'delete' ? 'cancelled' : (r.new_data?.status === 'approved' ? 'approved' : r.new_data?.status === 'rejected' ? 'rejected' : 'in_progress')} label={r.table_name === 'approvals' && ['approved', 'rejected'].includes(r.new_data?.status) ? r.new_data.status : r.action === 'insert' ? 'created' : r.action === 'delete' ? 'deleted' : 'updated'} /> },
          { key: 'changed_fields', label: 'Fields', render: (r) => <span className="text-[12px] text-mute">{(r.changed_fields ?? []).join(', ') || '—'}</span> },
        ]} />
      <Modal open={!!open} wide title={`Audit entry #${open?.id}`} onClose={() => setOpen(null)}>
        {open && <>
          <dl className="kv mb-3"><dt>When</dt><dd className="num">{fmt.dateTime(open.at)}</dd><dt>User</dt><dd>{open.actor_name ?? 'System'}{open.actor_role ? ` · ${open.actor_role}` : ''}</dd><dt>Action</dt><dd>{open.context ?? '—'}</dd><dt>Record</dt><dd>{fmt.label(open.table_name)} {open.entity_label ?? open.row_id}</dd></dl>
          <div className="overflow-x-auto rounded-lg border border-mute-200"><table className="tbl"><thead><tr><th>Field</th><th>Before</th><th>After</th></tr></thead>
            <tbody>{changed(open).map((k) => (
              <tr key={k}><td className="font-medium">{k}</td><td className="max-w-[320px] break-words text-[12px] text-mute">{open.old_data ? JSON.stringify(open.old_data[k]) : '—'}</td><td className="max-w-[320px] break-words text-[12px]">{open.new_data ? JSON.stringify(open.new_data[k]) : '—'}</td></tr>
            ))}</tbody></table></div>
        </>}
      </Modal>
    </>
  );
}

