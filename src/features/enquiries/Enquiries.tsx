import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAction, useComputed, useRow, useRows } from '@/app/hooks';
import { useSession } from '@/app/session';
import { DataTable } from '@/components/DataTable';
import { Field, Modal, Notice, PageHeader, Panel, Pill, StatusPill, Tabs, Empty } from '@/components/ui';
import { useCrumb } from '@/app/crumbs';
import { Plus } from 'lucide-react';
import { fmt } from '@/lib/format';
import { addDays, todayIso } from '@/domain/dates';
import { ratioTotal, splitByRatios } from '@/domain/consumption';
import { computeCosting, quoteMarginPct, suggestComponents, type CategoryCostBasis, type CostComponent } from '@/domain/costing';
import { loadDecisionContext, loadEnquiryInput } from '@/api/decision';
import { assessFeasibility } from '@/domain/feasibility';
import { FeasibilityResultView } from '@/features/decision/Feasibility';

// ------------------------------------------------------------------ enquiry form
interface Ratio { id: string; pct: number }
export function EnquiryFormModal({ onClose, enquiry, presetBuyer }: { onClose: () => void; enquiry?: any; presetBuyer?: string | null }) {
  const { run, busy } = useAction();
  const nav = useNavigate();
  const { rows: buyers } = useRows<any>('buyers', { filters: [['status', 'neq', 'inactive']], order: [['name', 'asc']] });
  const { rows: cats } = useRows<any>('garment_categories', { order: [['name', 'asc']] });
  const { rows: colours } = useRows<any>('colours', { order: [['name', 'asc']] });
  const { rows: sizes } = useRows<any>('sizes', { order: [['sort_order', 'asc']] });
  const { rows: styles } = useRows<any>('styles', { order: [['code', 'asc']] });
  const { rows: eCols } = useRows<any>('enquiry_colours', { filters: [['enquiry_id', 'eq', enquiry?.id]] }, !!enquiry);
  const { rows: eSizes } = useRows<any>('enquiry_size_ratios', { filters: [['enquiry_id', 'eq', enquiry?.id]] }, !!enquiry);
  const [v, setV] = useState<any>(() => enquiry ? { ...enquiry } : {
    buyer_id: presetBuyer ?? '', style_id: '', style_name: '', category_code: 'TEE', quantity: 10000, target_price_usd: '', required_delivery: addDays(todayIso(), 120),
    destination_port: '', incoterm: 'FOB', gsm: 180, fabric_desc: '', notes: '',
  });
  const [cols, setCols] = useState<Ratio[]>([]);
  const [szs, setSzs] = useState<Record<string, number>>({ S: 20, M: 30, L: 30, XL: 20 });
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => { if (enquiry && eCols.length) setCols(eCols.map((c) => ({ id: c.colour_id, pct: Number(c.ratio_pct) }))); }, [enquiry, eCols]);
  useEffect(() => { if (enquiry && eSizes.length) setSzs(Object.fromEntries(eSizes.map((s) => [s.size_code, Number(s.ratio_pct)]))); }, [enquiry, eSizes]);
  useEffect(() => { if (!enquiry && colours.length && !cols.length) setCols([{ id: colours.find((c) => c.code === 'BLK')?.id ?? colours[0].id, pct: 100 }]); }, [colours, enquiry, cols.length]);
  const set = (k: string, val: unknown) => setV((x: any) => ({ ...x, [k]: val }));
  const buyerStyles = styles.filter((s) => s.buyer_id === v.buyer_id);
  const colTotal = ratioTotal(cols.map((c) => ({ ratioPct: c.pct })));
  const sizeTotal = ratioTotal(Object.values(szs).filter((x) => x > 0).map((x) => ({ ratioPct: x })));

  const validate = () => {
    const e: Record<string, string> = {};
    if (!v.buyer_id) e.buyer_id = 'Select a buyer';
    if (!String(v.style_name ?? '').trim()) e.style_name = 'Style name is required';
    if (!(Number(v.quantity) > 0)) e.quantity = 'Quantity must be greater than zero';
    if (!v.required_delivery || v.required_delivery < todayIso()) e.required_delivery = 'Delivery date must be today or later';
    if (v.target_price_usd !== '' && v.target_price_usd !== null && !(Number(v.target_price_usd) > 0)) e.target_price_usd = 'Must be positive';
    if (!cols.length) e.colours = 'Add at least one colour';
    if (new Set(cols.map((c) => c.id)).size !== cols.length) e.colours = 'Each colour once';
    if (Math.abs(colTotal - 100) > 0.01) e.colours = `Colour ratio totals ${colTotal}% — must be 100%`;
    if (Math.abs(sizeTotal - 100) > 0.01) e.sizes = `Size ratio totals ${sizeTotal}% — must be 100%`;
    setErrors(e);
    return !Object.keys(e).length;
  };
  const submit = async () => {
    if (!validate()) return;
    const r = await run<any>('save_enquiry', {
      ...v, id: enquiry?.id ?? '', quantity: Number(v.quantity), gsm: v.gsm ? Number(v.gsm) : '', target_price_usd: v.target_price_usd === '' ? '' : Number(v.target_price_usd),
      colours: cols.map((c) => ({ colour_id: c.id, ratio_pct: c.pct })), sizes: Object.entries(szs).filter(([, p]) => p > 0).map(([size_code, ratio_pct]) => ({ size_code, ratio_pct })),
    }, (r) => `Enquiry ${r.enquiry_no} saved`);
    if (r) { onClose(); if (!enquiry) nav(`/enquiries/${r.id}`); }
  };
  const preview = useMemo(() => {
    if (Math.abs(colTotal - 100) > 0.01 || Math.abs(sizeTotal - 100) > 0.01 || !(Number(v.quantity) > 0)) return null;
    return splitByRatios(Number(v.quantity), cols.map((c) => ({ id: c.id, ratioPct: c.pct })), Object.entries(szs).filter(([, p]) => p > 0).map(([code, p]) => ({ code, ratioPct: p })));
  }, [cols, szs, v.quantity, colTotal, sizeTotal]);

  return (
    <Modal open wide title={enquiry ? `Edit ${enquiry.enquiry_no}` : 'Register buyer enquiry'} onClose={onClose}
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy} onClick={submit}>Save enquiry</button></>}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Buyer" error={errors.buyer_id} className="sm:col-span-2">
          <select className="input" value={v.buyer_id} onChange={(e) => set('buyer_id', e.target.value)}><option value="">Select…</option>{buyers.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.code})</option>)}</select>
        </Field>
        <Field label="Existing style (optional)">
          <select className="input" value={v.style_id ?? ''} onChange={(e) => { const s = styles.find((x) => x.id === e.target.value); setV((x: any) => ({ ...x, style_id: e.target.value, ...(s ? { style_name: s.name, category_code: s.category_code, gsm: s.gsm ?? x.gsm } : {}) })); }}>
            <option value="">New style</option>{buyerStyles.map((s) => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
          </select>
        </Field>
        <Field label="Style name" error={errors.style_name}><input className="input" value={v.style_name} onChange={(e) => set('style_name', e.target.value)} /></Field>
        <Field label="Garment category"><select className="input" value={v.category_code} onChange={(e) => { const c = cats.find((x) => x.code === e.target.value); setV((x: any) => ({ ...x, category_code: e.target.value, gsm: c?.default_gsm ?? '' })); }}>{cats.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></Field>
        <Field label="Quantity (pcs)" error={errors.quantity}><input className="input num" type="number" min={1} step={100} value={v.quantity} onChange={(e) => set('quantity', e.target.value)} /></Field>
        <Field label="Target price USD/pc" error={errors.target_price_usd} hint="Buyer's indicated target, optional"><input className="input num" type="number" step="0.01" value={v.target_price_usd ?? ''} onChange={(e) => set('target_price_usd', e.target.value)} /></Field>
        <Field label="Required delivery (in-store / DC)" error={errors.required_delivery}><input className="input num" type="date" value={v.required_delivery} onChange={(e) => set('required_delivery', e.target.value)} /></Field>
        <Field label="Destination port"><input className="input" value={v.destination_port ?? ''} onChange={(e) => set('destination_port', e.target.value)} /></Field>
        <Field label="Incoterm"><select className="input" value={v.incoterm} onChange={(e) => set('incoterm', e.target.value)}>{['FOB', 'FCA', 'CIF', 'CFR', 'DDP', 'EXW'].map((x) => <option key={x}>{x}</option>)}</select></Field>
        <Field label="Fabric GSM" hint="Knit categories"><input className="input num" type="number" value={v.gsm ?? ''} onChange={(e) => set('gsm', e.target.value)} /></Field>
        <Field label="Fabric description" className="sm:col-span-2"><input className="input" value={v.fabric_desc ?? ''} onChange={(e) => set('fabric_desc', e.target.value)} /></Field>
      </div>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <div>
          <div className="mb-2 flex items-center justify-between"><h3>Colour ratio</h3><span className={`num text-[12px] ${Math.abs(colTotal - 100) > 0.01 ? 'text-bad' : 'text-ok'}`}>{colTotal}%</span></div>
          {cols.map((c, i) => (
            <div key={i} className="mb-1.5 flex gap-2">
              <select className="input" value={c.id} onChange={(e) => setCols(cols.map((x, j) => (j === i ? { ...x, id: e.target.value } : x)))}>{colours.map((cc) => <option key={cc.id} value={cc.id}>{cc.name}</option>)}</select>
              <input className="input num w-24" type="number" step="0.5" value={c.pct} onChange={(e) => setCols(cols.map((x, j) => (j === i ? { ...x, pct: Number(e.target.value) } : x)))} />
              <button className="btn-ghost btn-sm" onClick={() => setCols(cols.filter((_, j) => j !== i))} aria-label="Remove colour">✕</button>
            </div>
          ))}
          <div className="flex gap-2">
            <button className="btn-ghost btn-sm" onClick={() => setCols([...cols, { id: colours.find((x) => !cols.some((c) => c.id === x.id))?.id ?? colours[0]?.id, pct: 0 }])}>+ Add colour</button>
            <button className="btn-ghost btn-sm" onClick={() => setCols(cols.map((c) => ({ ...c, pct: Math.round((100 / cols.length) * 100) / 100 })).map((c, i, a) => (i === a.length - 1 ? { ...c, pct: Math.round((100 - a.slice(0, -1).reduce((s, x) => s + x.pct, 0)) * 100) / 100 } : c)))}>Split evenly</button>
          </div>
          {errors.colours && <div className="mt-1 text-[11.5px] text-bad">{errors.colours}</div>}
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between"><h3>Size ratio</h3><span className={`num text-[12px] ${Math.abs(sizeTotal - 100) > 0.01 ? 'text-bad' : 'text-ok'}`}>{sizeTotal}%</span></div>
          <div className="grid grid-cols-6 gap-1.5">
            {sizes.map((s) => (
              <label key={s.code} className="text-center"><span className="label">{s.code}</span>
                <input className="input num px-1 text-center" type="number" min={0} step="1" value={szs[s.code] ?? 0} onChange={(e) => setSzs({ ...szs, [s.code]: Number(e.target.value) })} /></label>
            ))}
          </div>
          {errors.sizes && <div className="mt-1 text-[11.5px] text-bad">{errors.sizes}</div>}
          {preview && <p className="mt-2 text-[12px] text-mute">Matrix preview: {preview.length} colour × size cells, largest cell {fmt.num(Math.max(...preview.map((p) => p.quantity)))} pcs.</p>}
        </div>
      </div>
      <Field label="Notes" className="mt-3"><textarea className="input h-16 py-1.5" value={v.notes ?? ''} onChange={(e) => set('notes', e.target.value)} /></Field>
    </Modal>
  );
}

// ------------------------------------------------------------------ list
export function EnquiryList() {
  const nav = useNavigate();
  const { can } = useSession();
  const [sp, setSp] = useSearchParams();
  const { rows, loading } = useRows<any>('v_enquiry_summary', { order: [['received_on', 'desc']] });
  const open = sp.get('new') === '1';
  return (
    <>
      <PageHeader title="Enquiries" subtitle="Buyer enquiries registered by the team or received from CRM. Costing and quotations are built from here."
        actions={can('enquiries.create') && <button className="btn-primary" onClick={() => setSp({ new: '1' })}><Plus size={14} />New enquiry</button>} />
      <DataTable rows={rows} loading={loading} onRowClick={(r) => nav(`/enquiries/${r.id}`)} csvName="enquiries" exportable={can('enquiries.export')} searchKeys={['enquiry_no', 'buyer_name', 'style_name', 'category_name']}
        filters={[
          { key: 'status', label: 'Status', options: ['new', 'costing', 'quoted', 'won', 'lost', 'dropped'].map((s) => ({ value: s, label: fmt.label(s) })), match: (r, v) => r.status === v },
          { key: 'source', label: 'Source', options: [{ value: 'manual', label: 'Manual' }, { value: 'crm', label: 'CRM' }], match: (r, v) => r.source === v },
        ]}
        columns={[
          { key: 'enquiry_no', label: 'Enquiry', render: (r) => <span className="num font-medium">{r.enquiry_no}</span> },
          { key: 'received_on', label: 'Received', render: (r) => <span className="num">{fmt.date(r.received_on)}</span> },
          { key: 'buyer_name', label: 'Buyer' },
          { key: 'style_name', label: 'Style', render: (r) => <><div>{r.style_name}</div><div className="text-[11.5px] text-mute">{r.category_name}</div></> },
          { key: 'quantity', label: 'Qty', align: 'right', render: (r) => <span className="num">{fmt.num(r.quantity)}</span> },
          { key: 'target_price_usd', label: 'Target', align: 'right', render: (r) => <span className="num">{r.target_price_usd ? fmt.usd(r.target_price_usd, 2) : '—'}</span> },
          { key: 'required_delivery', label: 'Delivery', render: (r) => <span className="num">{fmt.date(r.required_delivery)}</span> },
          { key: 'current_quote', label: 'Quotation', render: (r) => r.current_quote ? <span className="num">{r.current_quote} <StatusPill status={r.quote_status} /></span> : '—' },
          { key: 'source', label: 'Source', render: (r) => r.source === 'crm' ? <Pill tone="info">CRM</Pill> : <span className="text-[12px] text-mute">Manual</span> },
          { key: 'status', label: 'Status', render: (r) => <StatusPill status={r.status} /> },
        ]} />
      {open && <EnquiryFormModal onClose={() => setSp({})} presetBuyer={sp.get('buyer')} />}
    </>
  );
}

// ------------------------------------------------------------------ costing editor
export function CostingEditor({ enquiry, basedOn, onSaved }: { enquiry: any; basedOn?: any; onSaved: () => void }) {
  const { run, busy } = useAction();
  const { row: cat } = useRow<any>('garment_categories', enquiry.category_code, 'code');
  const { rows: params } = useRows<any>('research_parameters');
  const { rows: fx } = useRows<any>('fx_rates', { order: [['as_of', 'desc']], limit: 1 });
  const { rows: baseComps } = useRows<any>('costing_components', { filters: [['costing_sheet_id', 'eq', basedOn?.id]], order: [['sort_order', 'asc']] }, !!basedOn);
  const p = (k: string, d: number) => Number(params.find((x) => x.key === k)?.value ?? d);
  const [h, setH] = useState<any>(null);
  const [comps, setComps] = useState<CostComponent[]>([]);
  useEffect(() => {
    if (h || !cat || !params.length || !fx.length) return;
    if (basedOn && !baseComps.length) return;
    const head = basedOn ? {
      sam: Number(basedOn.sam), efficiency: Number(basedOn.efficiency), cost_per_minute_inr: Number(basedOn.cost_per_minute_inr), fx_rate: Number(basedOn.fx_rate),
      overhead_pct: Number(basedOn.overhead_pct), finance_pct: Number(basedOn.finance_pct), commission_pct: Number(basedOn.commission_pct), target_margin_pct: Number(basedOn.target_margin_pct), notes: '',
    } : {
      sam: Number(cat.sam_avg), efficiency: p('costing.default_efficiency', 0.75), cost_per_minute_inr: p('costing.default_cpm_inr', 5.3), fx_rate: Number(fx[0].inr_per_unit),
      overhead_pct: p('costing.overhead_pct', 12), finance_pct: p('costing.finance_pct', 1.5), commission_pct: p('costing.commission_pct', 2), target_margin_pct: 15, notes: '',
    };
    setH(head);
    setComps(basedOn ? baseComps.map((c) => ({ component_type: c.component_type, description: c.description, uom: c.uom, qty_per_pc: Number(c.qty_per_pc), rate_inr: Number(c.rate_inr), wastage_pct: Number(c.wastage_pct), basis: c.basis }))
      : suggestComponents({ category: num(cat) as CategoryCostBasis, gsm: enquiry.gsm, sam: head.sam, efficiency: head.efficiency, costPerMinuteInr: head.cost_per_minute_inr }));
  }, [cat, params, fx, basedOn, baseComps, h, enquiry.gsm]);
  if (!h || !cat) return <Empty>Loading costing basis…</Empty>;

  let result: ReturnType<typeof computeCosting> | null = null;
  let err = '';
  try { result = computeCosting({ components: comps, overheadPct: h.overhead_pct, financePct: h.finance_pct, commissionPct: h.commission_pct, targetMarginPct: h.target_margin_pct, fxRate: h.fx_rate }); }
  catch (e) { err = (e as Error).message; }
  const setHead = (k: string, val: number) => {
    const next = { ...h, [k]: val };
    setH(next);
    if (k === 'sam' || k === 'efficiency' || k === 'cost_per_minute_inr') setComps(comps.map((c) => c.component_type === 'labour' ? { ...c, qty_per_pc: Math.round((next.sam / next.efficiency) * 10000) / 10000, rate_inr: next.cost_per_minute_inr, description: `CM labour: ${next.sam} SAM ÷ ${(next.efficiency * 100).toFixed(0)}% efficiency` } : c));
  };
  const invalid = comps.some((c) => !(c.qty_per_pc >= 0) || !(c.rate_inr >= 0) || !c.description.trim()) || !(h.sam > 0) || !(h.efficiency > 0 && h.efficiency <= 1) || !!err;
  const save = async () => {
    const r = await run('save_costing_sheet', { enquiry_id: enquiry.id, category_code: enquiry.category_code, quantity: enquiry.quantity, ...h, components: comps }, (x: any) => `Costing v${x.version} saved — suggested FOB $${Number(x.suggested_fob_usd).toFixed(2)}`);
    if (r) onSaved();
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
      <Panel title="Cost components (INR per piece)" note="Amount = qty × rate × (1 + wastage). Labour = SAM ÷ efficiency × cost per minute." bodyClass="p-0 overflow-x-auto"
        actions={<button className="btn-ghost btn-sm" onClick={() => setComps(suggestComponents({ category: num(cat) as CategoryCostBasis, gsm: enquiry.gsm, sam: h.sam, efficiency: h.efficiency, costPerMinuteInr: h.cost_per_minute_inr }))}>Reset to category defaults</button>}>
        <table className="tbl">
          <thead><tr><th>Type</th><th>Description</th><th>UoM</th><th className="text-right">Qty/pc</th><th className="text-right">Rate ₹</th><th className="text-right">Waste %</th><th className="text-right">Amount ₹</th><th /></tr></thead>
          <tbody>
            {comps.map((c, i) => (
              <tr key={i}>
                <td><select className="input h-7 w-[104px]" value={c.component_type} onChange={(e) => setComps(comps.map((x, j) => (j === i ? { ...x, component_type: e.target.value as any } : x)))}>{['fabric', 'trim', 'labour', 'wash_print', 'testing', 'packing', 'freight', 'other'].map((t) => <option key={t}>{t}</option>)}</select></td>
                <td><input className="input h-7 min-w-[200px]" value={c.description} onChange={(e) => setComps(comps.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} title={c.basis} /></td>
                <td><input className="input h-7 w-14" value={c.uom} onChange={(e) => setComps(comps.map((x, j) => (j === i ? { ...x, uom: e.target.value } : x)))} /></td>
                {(['qty_per_pc', 'rate_inr', 'wastage_pct'] as const).map((k) => (
                  <td key={k} className="text-right"><input className={`input num h-7 w-[84px] text-right ${!(Number(c[k]) >= 0) ? 'input-error' : ''}`} type="number" step="0.0001" value={c[k]} onChange={(e) => setComps(comps.map((x, j) => (j === i ? { ...x, [k]: Number(e.target.value) } : x)))} /></td>
                ))}
                <td className="num text-right">{result ? result.lines[i]?.amount_inr.toFixed(2) : '—'}</td>
                <td><button className="btn-ghost btn-sm" onClick={() => setComps(comps.filter((_, j) => j !== i))} aria-label="Remove line">✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="px-3 py-2"><button className="btn-ghost btn-sm" onClick={() => setComps([...comps, { component_type: 'trim', description: '', uom: 'pc', qty_per_pc: 1, rate_inr: 0, wastage_pct: 0 }])}>+ Add component</button></div>
      </Panel>
      <div className="space-y-4">
        <Panel title="Costing basis">
          <div className="grid grid-cols-2 gap-2">
            {([['sam', 'SAM (min)', 0.1], ['efficiency', 'Efficiency (0–1)', 0.01], ['cost_per_minute_inr', 'Cost / min ₹', 0.05], ['fx_rate', 'FX ₹ per USD', 0.1], ['overhead_pct', 'Overhead %', 0.5], ['finance_pct', 'Finance %', 0.1], ['commission_pct', 'Commission %', 0.5], ['target_margin_pct', 'Target margin %', 0.5]] as const).map(([k, l, st]) => (
              <Field key={k} label={l}><input className="input num" type="number" step={st} value={h[k]} onChange={(e) => setHead(k, Number(e.target.value))} /></Field>
            ))}
          </div>
          <p className="mt-2 text-[11.5px] leading-4 text-mute">Default SAM for {cat.name}: {Number(cat.sam_avg)} min ({cat.sam_min ? `${Number(cat.sam_min)}–${Number(cat.sam_max)}` : "single value"}). Adjust to the style’s measured SAM.</p>
        </Panel>
        <Panel title="Result">
          {err ? <Notice tone="bad">{err}</Notice> : result && (
            <dl className="kv">
              <dt>Direct cost</dt><dd className="num">{fmt.inr(result.directInr)}</dd>
              <dt>+ Overhead</dt><dd className="num">{fmt.inr(result.overheadInr)}</dd>
              <dt>+ Finance</dt><dd className="num">{fmt.inr(result.financeInr)}</dd>
              <dt>Total cost</dt><dd className="num font-medium">{fmt.inr(result.totalInr)} = {fmt.usd(result.totalUsd, 2)}</dd>
              <dt>Suggested FOB</dt><dd className="num font-medium text-accent">{fmt.usd(result.suggestedFobUsd, 2)}</dd>
              <dt>Margin at FOB</dt><dd className="num">{fmt.pct(quoteMarginPct(result.suggestedFobUsd, result.totalUsd, h.commission_pct))}</dd>
              {enquiry.target_price_usd && <><dt>At buyer target</dt><dd className="num">{fmt.usd(enquiry.target_price_usd, 2)} → {fmt.pct(quoteMarginPct(Number(enquiry.target_price_usd), result.totalUsd, h.commission_pct))}</dd></>}
            </dl>
          )}
          <button className="btn-primary mt-3 w-full" disabled={busy || invalid} onClick={save}>Save as new costing version</button>
        </Panel>
      </div>
    </div>
  );
}

function num(c: any) {
  const out: any = { ...c };
  for (const k of ['sam_avg', 'fabric_rate_inr', 'wastage_pct', 'trims_cost_inr', 'wash_print_inr', 'body_length_cm', 'half_chest_cm', 'sleeve_length_cm', 'half_bicep_cm', 'woven_m_per_pc']) out[k] = c[k] === null ? null : Number(c[k]);
  return out;
}

// ------------------------------------------------------------------ detail
export function EnquiryDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { can, db } = useSession();
  const canWrite = can('enquiries.create');
  const { run, busy } = useAction();
  const { row: e } = useRow<any>('v_enquiry_summary', id);
  const { rows: cols } = useRows<any>('enquiry_colours', { filters: [['enquiry_id', 'eq', id]] });
  const { rows: szs } = useRows<any>('enquiry_size_ratios', { filters: [['enquiry_id', 'eq', id]] });
  const { rows: colours } = useRows<any>('colours');
  const { rows: costings } = useRows<any>('costing_sheets', { filters: [['enquiry_id', 'eq', id]], order: [['version', 'desc']] });
  const { rows: quotes } = useRows<any>('v_quotation_summary', { filters: [['enquiry_id', 'eq', id]], order: [['revision_no', 'desc']] });
  const [tab, setTab] = useState<'overview' | 'costing' | 'quotes' | 'feas'>('overview');
  const [edit, setEdit] = useState(false);
  const [newCost, setNewCost] = useState(false);
  const [quoteFor, setQuoteFor] = useState<any | null>(null);
  const [closeAs, setCloseAs] = useState<'lost' | 'dropped' | null>(null);
  const [note, setNote] = useState('');
  const [feasExf, setFeasExf] = useState<string>('');
  useCrumb(e?.enquiry_no);
  const feas = useComputed(['enq-feas', id, feasExf], async () => {
    const { order } = await loadEnquiryInput(db, id!, feasExf);
    const ctx = await loadDecisionContext(db, { buyerId: order.buyer_id });
    return assessFeasibility(order, ctx);
  }, tab === 'feas' && !!feasExf && costings.length > 0);
  useEffect(() => { if (e && !feasExf) setFeasExf(addDays(e.required_delivery, -30)); }, [e, feasExf]);
  if (!e) return <Empty>Loading enquiry…</Empty>;
  const closed = ['won', 'lost', 'dropped'].includes(e.status);
  const matrix = splitByRatios(Number(e.quantity), cols.map((c) => ({ id: c.colour_id, ratioPct: Number(c.ratio_pct) })), szs.map((s) => ({ code: s.size_code, ratioPct: Number(s.ratio_pct) })));
  const sizeCodes = szs.map((s) => s.size_code);

  return (
    <>
      <PageHeader title={<>{e.enquiry_no} <span className="font-normal text-mute">· {e.style_name}</span></>}
        subtitle={<><Link to={`/buyers/${e.buyer_id}`}>{e.buyer_name}</Link> · {e.category_name} · {fmt.num(e.quantity)} pcs · delivery {fmt.date(e.required_delivery)} · received {fmt.date(e.received_on)} ({e.age_days} d ago){e.source === 'crm' && <> · from CRM {e.crm_ref}</>}</>}
        actions={<>
          <StatusPill status={e.status} />
          {e.order_no && <Link className="btn-secondary no-underline" to={`/orders`}>Order {e.order_no}</Link>}
          {canWrite && !closed && <button className="btn-secondary" onClick={() => setEdit(true)}>Edit</button>}
          {canWrite && !closed && <button className="btn-ghost" onClick={() => setCloseAs('lost')}>Mark lost</button>}
          {canWrite && !closed && <button className="btn-ghost" onClick={() => setCloseAs('dropped')}>Drop</button>}
          {canWrite && ['lost', 'dropped'].includes(e.status) && <button className="btn-secondary" disabled={busy} onClick={() => run('set_enquiry_status', { id: e.id, status: 'new', note: 'Reopened' }, 'Enquiry reopened')}>Reopen</button>}
        </>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'overview', label: 'Requirements' }, { key: 'costing', label: 'Costing', count: costings.length }, { key: 'quotes', label: 'Quotations', count: quotes.length }, { key: 'feas', label: 'Pre-order feasibility' }]} />
      {tab === 'overview' && (
        <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
          <Panel title="Requirements">
            <dl className="kv">
              <dt>Buyer</dt><dd>{e.buyer_name}</dd><dt>Style</dt><dd>{e.style_name}</dd><dt>Category</dt><dd>{e.category_name}</dd>
              <dt>Quantity</dt><dd className="num">{fmt.num(e.quantity)}</dd><dt>Target price</dt><dd className="num">{e.target_price_usd ? fmt.usd(e.target_price_usd, 2) : '—'}</dd>
              <dt>Delivery</dt><dd className="num">{fmt.date(e.required_delivery)} ({e.days_to_delivery} d)</dd><dt>Port / Incoterm</dt><dd>{e.destination_port || '—'} · {e.incoterm}</dd>
              <dt>Fabric</dt><dd>{e.fabric_desc || '—'} {e.gsm ? `· ${e.gsm} GSM` : ''}</dd><dt>Owner</dt><dd>{e.owner_name ?? '—'}</dd><dt>Notes</dt><dd className="whitespace-pre-line">{e.notes || '—'}</dd>
            </dl>
          </Panel>
          <Panel title="Colour × size quantities" note="Derived from ratios with the largest-remainder method (identical to order conversion)" bodyClass="p-0 overflow-x-auto">
            <table className="tbl">
              <thead><tr><th>Colour</th><th className="text-right">Ratio</th>{sizeCodes.map((s) => <th key={s} className="text-right">{s} <span className="font-normal normal-case">{szs.find((x) => x.size_code === s)?.ratio_pct}%</span></th>)}<th className="text-right">Total</th></tr></thead>
              <tbody>{cols.map((c) => {
                const col = colours.find((x) => x.id === c.colour_id);
                const cells = matrix.filter((m) => m.colourId === c.colour_id);
                return <tr key={c.id}><td><span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm align-middle" style={{ background: col?.hex }} />{col?.name}</td><td className="num text-right">{c.ratio_pct}%</td>
                  {sizeCodes.map((s) => <td key={s} className="num text-right">{fmt.num(cells.find((m) => m.sizeCode === s)?.quantity)}</td>)}<td className="num text-right font-medium">{fmt.num(cells.reduce((a, x) => a + x.quantity, 0))}</td></tr>;
              })}</tbody>
            </table>
          </Panel>
        </div>
      )}
      {tab === 'costing' && (
        <>
          {costings.length > 0 && (
            <div className="mb-4"><DataTable rows={costings} dense columns={[
              { key: 'version', label: 'Version', render: (r) => <span className="num">v{r.version}</span> },
              { key: 'created_at', label: 'Created', render: (r) => <span className="num">{fmt.dateTime(r.created_at)}</span> },
              { key: 'sam', label: 'SAM', align: 'right', render: (r) => <span className="num">{r.sam}</span> },
              { key: 'efficiency', label: 'Eff.', align: 'right', render: (r) => <span className="num">{fmt.pct(Number(r.efficiency) * 100, 0)}</span> },
              { key: 'total_cost_inr', label: 'Cost ₹', align: 'right', render: (r) => <span className="num">{fmt.inr(r.total_cost_inr)}</span> },
              { key: 'total_cost_usd', label: 'Cost $', align: 'right', render: (r) => <span className="num">{fmt.usd(r.total_cost_usd, 2)}</span> },
              { key: 'suggested_fob_usd', label: 'Suggested FOB', align: 'right', render: (r) => <span className="num">{fmt.usd(r.suggested_fob_usd, 2)}</span> },
              { key: 'target_margin_pct', label: 'Target margin', align: 'right', render: (r) => <span className="num">{r.target_margin_pct}%</span> },
              { key: 'a', label: '', sortable: false, render: (r) => canWrite && !closed && <button className="btn-primary btn-sm" onClick={() => setQuoteFor(r)}>Create quotation</button> },
            ]} /></div>
          )}
          {canWrite && !closed ? (newCost || !costings.length ? <CostingEditor enquiry={e} basedOn={costings[0]} onSaved={() => setNewCost(false)} />
            : <button className="btn-secondary" onClick={() => setNewCost(true)}>New costing version{costings.length ? ` (from v${costings[0].version})` : ''}</button>)
            : !costings.length && <Empty>No costing yet.</Empty>}
        </>
      )}
      {tab === 'quotes' && (
        <DataTable rows={quotes} onRowClick={(r) => nav(`/quotations/${r.id}`)} empty="No quotations yet — create one from a costing version." columns={[
          { key: 'quote_no', label: 'Quotation', render: (r) => <span className="num font-medium">{r.quote_no} r{r.revision_no}</span> },
          { key: 'fob_usd', label: 'FOB', align: 'right', render: (r) => <span className="num">{fmt.usd(r.fob_usd, 2)}</span> },
          { key: 'margin_pct', label: 'Margin', align: 'right', render: (r) => <span className="num">{fmt.pct(r.margin_pct)}</span> },
          { key: 'costing_version', label: 'Costing', render: (r) => <span className="num">v{r.costing_version}</span> },
          { key: 'valid_until', label: 'Valid until', render: (r) => <span className="num">{fmt.date(r.valid_until)}</span> },
          { key: 'status', label: 'Status', render: (r) => <StatusPill status={r.status} /> },
        ]} />
      )}
      {tab === 'feas' && (
        <>
          <Panel className="mb-4" title="Pre-order feasibility" note="Assess an enquiry before a PO exists, using the latest costing and the quoted (or suggested) FOB.">
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Assumed ex-factory date"><input className="input num w-44" type="date" value={feasExf} onChange={(x) => setFeasExf(x.target.value)} /></Field>
              <span className="pb-2 text-[12px] text-mute">Default: 30 days before required delivery (typical sea transit).</span>
            </div>
          </Panel>
          {!costings.length ? <Notice tone="warn">Create a costing sheet first — feasibility needs SAM and cost.</Notice> : feas.error ? <Notice tone="bad">{feas.error.message}</Notice> : feas.data ? <FeasibilityResultView r={feas.data} /> : <Empty>Assessing…</Empty>}
        </>
      )}

      {edit && <EnquiryFormModal enquiry={e} onClose={() => setEdit(false)} />}
      {quoteFor && <CreateQuoteModal costing={quoteFor} enquiry={e} onClose={() => setQuoteFor(null)} />}
      <Modal open={!!closeAs} title={closeAs === 'lost' ? 'Mark enquiry as lost' : 'Drop enquiry'} onClose={() => setCloseAs(null)}
        footer={<><button className="btn-secondary" onClick={() => setCloseAs(null)}>Cancel</button><button className="btn-danger" disabled={busy || !note.trim()} onClick={async () => { if (await run('set_enquiry_status', { id: e.id, status: closeAs, note: `${closeAs === 'lost' ? 'Lost' : 'Dropped'}: ${note}` }, 'Enquiry updated')) { setCloseAs(null); setNote(''); } }}>Confirm</button></>}>
        <Field label="Reason (required)"><textarea className="input h-20 py-1.5" value={note} onChange={(x) => setNote(x.target.value)} /></Field>
      </Modal>
    </>
  );
}

function CreateQuoteModal({ costing, enquiry, onClose }: { costing: any; enquiry: any; onClose: () => void }) {
  const { run, busy } = useAction();
  const nav = useNavigate();
  const [fob, setFob] = useState<number>(Number(costing.suggested_fob_usd));
  const [valid, setValid] = useState(addDays(todayIso(), 30));
  const [notes, setNotes] = useState('');
  const m = fob > 0 ? quoteMarginPct(fob, Number(costing.total_cost_usd), Number(costing.commission_pct)) : null;
  return (
    <Modal open title={`Quotation from costing v${costing.version}`} onClose={onClose}
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !(fob > 0) || valid < todayIso()} onClick={async () => {
        const r = await run<any>('create_quotation', { costing_sheet_id: costing.id, fob_usd: fob, valid_until: valid, notes }, (x: any) => `${x.quote_no} r${x.revision_no} created — ${x.status.replace('_', ' ')}`);
        if (r) { onClose(); nav(`/quotations/${r.id}`); }
      }}>Create quotation</button></>}>
      <dl className="kv mb-3"><dt>Cost</dt><dd className="num">{fmt.usd(costing.total_cost_usd, 2)} / pc (ex-commission)</dd><dt>Suggested FOB</dt><dd className="num">{fmt.usd(costing.suggested_fob_usd, 2)}</dd>{enquiry.target_price_usd && <><dt>Buyer target</dt><dd className="num">{fmt.usd(enquiry.target_price_usd, 2)}</dd></>}</dl>
      <div className="grid grid-cols-2 gap-3">
        <Field label="FOB USD / pc"><input className="input num" type="number" step="0.01" value={fob} onChange={(x) => setFob(Number(x.target.value))} /></Field>
        <Field label="Valid until" error={valid < todayIso() ? 'Must be in the future' : undefined}><input className="input num" type="date" value={valid} onChange={(x) => setValid(x.target.value)} /></Field>
      </div>
      <p className={`mt-2 text-[12.5px] ${m !== null && m < 12 ? 'text-bad' : 'text-mute'}`}>Margin after {costing.commission_pct}% commission: <span className="num">{fmt.pct(m)}</span>{m !== null && m < 12 && ' — below the 12% floor; Sales Manager approval will be requested'}{m !== null && m < 8 && ' (below 8%: Head of Sales)'}</p>
      <Field label="Notes" className="mt-2"><input className="input" value={notes} onChange={(x) => setNotes(x.target.value)} /></Field>
    </Modal>
  );
}
