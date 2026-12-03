import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useAction, useRow, useRows } from '@/app/hooks';
import { useSession } from '@/app/session';
import { DataTable } from '@/components/DataTable';
import { Field, Kpi, KpiStrip, Modal, PageHeader, Panel, StatusPill, Tabs, Empty } from '@/components/ui';
import { SourceStamp } from '@/components/SourceStamp';
import { useCrumb } from '@/app/crumbs';
import { Plus, Wallet } from 'lucide-react';
import { fmt } from '@/lib/format';

const schema = z.object({
  code: z.string().trim().regex(/^[A-Z0-9]{2,6}$/, '2–6 capital letters/digits'),
  name: z.string().trim().min(2, 'Required'),
  country: z.string().trim().min(2, 'Required'),
  market: z.enum(['EU', 'UK', 'US', 'Other']),
  segment: z.string().trim().min(1, 'Required'),
  payment_term_code: z.string().min(1, 'Required'),
  credit_limit_usd: z.coerce.number().min(0, 'Cannot be negative'),
  late_penalty_pct_per_week: z.coerce.number().min(0).max(10, 'Max 10% per week'),
  status: z.enum(['active', 'on_hold', 'inactive']),
  notes: z.string().optional(),
  contacts: z.array(z.object({ name: z.string().trim().min(1, 'Name required'), role: z.string().optional(), email: z.string().trim().email('Invalid email').or(z.literal('')), phone: z.string().optional(), is_primary: z.boolean() })),
  preferences: z.array(z.object({ pref_type: z.string(), detail: z.string().trim().min(1, 'Required') })),
});
type BuyerForm = z.infer<typeof schema>;

export function BuyerFormModal({ open, onClose, buyer }: { open: boolean; onClose: () => void; buyer?: any }) {
  const { run, busy } = useAction();
  const nav = useNavigate();
  const { rows: terms } = useRows<any>('payment_terms');
  const { rows: contacts } = useRows<any>('buyer_contacts', { filters: [['buyer_id', 'eq', buyer?.id]] }, !!buyer);
  const { rows: prefs } = useRows<any>('buyer_preferences', { filters: [['buyer_id', 'eq', buyer?.id]] }, !!buyer);
  const f = useForm<BuyerForm>({
    resolver: zodResolver(schema),
    values: buyer ? {
      code: buyer.code, name: buyer.name, country: buyer.country, market: buyer.market, segment: buyer.segment, payment_term_code: buyer.payment_term_code,
      credit_limit_usd: Number(buyer.credit_limit_usd), late_penalty_pct_per_week: Number(buyer.late_penalty_pct_per_week), status: buyer.status, notes: buyer.notes,
      contacts: contacts.map((c) => ({ name: c.name, role: c.role, email: c.email ?? '', phone: c.phone ?? '', is_primary: c.is_primary })),
      preferences: prefs.map((p) => ({ pref_type: p.pref_type, detail: p.detail })),
    } : { code: '', name: '', country: '', market: 'EU', segment: 'Mid-market', payment_term_code: 'TT60', credit_limit_usd: 250000, late_penalty_pct_per_week: 1, status: 'active', notes: '', contacts: [{ name: '', role: 'Buyer', email: '', phone: '', is_primary: true }], preferences: [] },
  });
  const c = useFieldArray({ control: f.control, name: 'contacts' });
  const p = useFieldArray({ control: f.control, name: 'preferences' });
  const e = f.formState.errors;
  const submit = f.handleSubmit(async (v) => {
    const r = await run<any>('upsert_buyer', { ...v, id: buyer?.id ?? '' }, buyer ? 'Buyer updated' : 'Buyer created');
    if (r) { onClose(); if (!buyer) nav(`/buyers/${r.id}`); }
  });
  return (
    <Modal open={open} wide title={buyer ? `Edit ${buyer.name}` : 'New buyer'} onClose={onClose}
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy} onClick={submit}>Save buyer</button></>}>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Code" error={e.code?.message}><input className="input uppercase" disabled={!!buyer} {...f.register('code', { setValueAs: (v) => String(v).toUpperCase() })} /></Field>
          <Field label="Legal name" error={e.name?.message} className="sm:col-span-2"><input className="input" {...f.register('name')} /></Field>
          <Field label="Country" error={e.country?.message}><input className="input" {...f.register('country')} /></Field>
          <Field label="Market"><select className="input" {...f.register('market')}>{['EU', 'UK', 'US', 'Other'].map((m) => <option key={m}>{m}</option>)}</select></Field>
          <Field label="Segment" error={e.segment?.message}><input className="input" {...f.register('segment')} /></Field>
          <Field label="Payment terms"><select className="input" {...f.register('payment_term_code')}>{terms.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></Field>
          <Field label="Credit limit (USD)" error={e.credit_limit_usd?.message} hint="Finance may override via credit feed"><input className="input num" type="number" step="1000" {...f.register('credit_limit_usd')} /></Field>
          <Field label="Late penalty % per week" error={e.late_penalty_pct_per_week?.message}><input className="input num" type="number" step="0.5" {...f.register('late_penalty_pct_per_week')} /></Field>
          <Field label="Status"><select className="input" {...f.register('status')}><option value="active">Active</option><option value="on_hold">On hold</option><option value="inactive">Inactive</option></select></Field>
          <Field label="Notes" className="sm:col-span-2"><input className="input" {...f.register('notes')} /></Field>
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between"><h3>Contacts</h3><button type="button" className="btn-ghost btn-sm" onClick={() => c.append({ name: '', role: '', email: '', phone: '', is_primary: false })}>+ Add contact</button></div>
          {c.fields.map((fld, i) => (
            <div key={fld.id} className="mb-2 grid grid-cols-2 gap-2 sm:grid-cols-[1.2fr_1fr_1.4fr_1fr_auto_auto]">
              <Field label="Name" error={e.contacts?.[i]?.name?.message}><input className="input" {...f.register(`contacts.${i}.name`)} /></Field>
              <Field label="Role"><input className="input" {...f.register(`contacts.${i}.role`)} /></Field>
              <Field label="Email" error={e.contacts?.[i]?.email?.message}><input className="input" {...f.register(`contacts.${i}.email`)} /></Field>
              <Field label="Phone"><input className="input" {...f.register(`contacts.${i}.phone`)} /></Field>
              <label className="flex items-end gap-1 pb-2 text-[12px]"><input type="checkbox" {...f.register(`contacts.${i}.is_primary`)} /> Primary</label>
              <button type="button" className="btn-ghost btn-sm self-end" onClick={() => c.remove(i)}>Remove</button>
            </div>
          ))}
        </div>
        <div>
          <div className="mb-2 flex items-center justify-between"><h3>Preferences & requirements</h3><button type="button" className="btn-ghost btn-sm" onClick={() => p.append({ pref_type: 'compliance', detail: '' })}>+ Add preference</button></div>
          {p.fields.map((fld, i) => (
            <div key={fld.id} className="mb-2 grid grid-cols-[150px_1fr_auto] gap-2">
              <select className="input" {...f.register(`preferences.${i}.pref_type`)}>{['compliance', 'testing', 'packaging', 'labelling', 'fabric', 'shipping', 'other'].map((t) => <option key={t}>{t}</option>)}</select>
              <div><input className="input" {...f.register(`preferences.${i}.detail`)} />{e.preferences?.[i]?.detail && <span className="text-[11.5px] text-bad">{e.preferences[i]!.detail!.message}</span>}</div>
              <button type="button" className="btn-ghost btn-sm" onClick={() => p.remove(i)}>Remove</button>
            </div>
          ))}
        </div>
      </form>
    </Modal>
  );
}

export function BuyerList() {
  const nav = useNavigate();
  const { can } = useSession();
  const { rows, loading } = useRows<any>('v_buyer_summary', { order: [['name', 'asc']] });
  const [open, setOpen] = useState(false);
  return (
    <>
      <PageHeader title="Buyers" subtitle="Buyer master records, payment terms, credit position and commercial performance."
        actions={can('buyers.create') && <button className="btn-primary" onClick={() => setOpen(true)}><Plus size={14} />New buyer</button>} />
      <DataTable rows={rows} loading={loading} onRowClick={(r) => nav(`/buyers/${r.id}`)} csvName="buyers" exportable={can('buyers.export')} searchKeys={['code', 'name', 'country', 'segment']}
        filters={[
          { key: 'market', label: 'Market', options: ['EU', 'UK', 'US', 'Other'].map((m) => ({ value: m, label: m })), match: (r, v) => r.market === v },
          { key: 'credit', label: 'Credit', options: ['ok', 'watch', 'hold'].map((m) => ({ value: m, label: m.toUpperCase() })), match: (r, v) => r.credit_status === v },
        ]}
        columns={[
          { key: 'code', label: 'Code', render: (r) => <span className="num">{r.code}</span> },
          { key: 'name', label: 'Buyer', render: (r) => <><div className="font-medium">{r.name}</div><div className="text-[11.5px] text-mute">{r.country} · {r.segment}</div></> },
          { key: 'payment_term_name', label: 'Terms' },
          { key: 'credit_limit_usd', label: 'Limit', align: 'right', value: (r) => Number(r.fin_credit_limit_usd ?? r.credit_limit_usd), render: (r) => <span className="num">{fmt.usdK(r.fin_credit_limit_usd ?? r.credit_limit_usd)}</span> },
          { key: 'exposure_usd', label: 'Exposure', align: 'right', value: (r) => Number(r.exposure_usd), render: (r) => <span className="num">{fmt.usdK(r.exposure_usd)}</span> },
          { key: 'headroom_usd', label: 'Headroom', align: 'right', value: (r) => Number(r.headroom_usd), render: (r) => <span className={`num ${Number(r.headroom_usd) < 0 ? 'text-bad' : ''}`}>{fmt.usdK(r.headroom_usd)}</span> },
          { key: 'credit_status', label: 'Credit', render: (r) => <StatusPill status={r.credit_status} /> },
          { key: 'orders_active', label: 'Active', align: 'right', render: (r) => <span className="num">{r.orders_active}</span> },
          { key: 'order_value_usd', label: 'Order value', align: 'right', value: (r) => Number(r.order_value_usd), render: (r) => <span className="num">{fmt.usdK(r.order_value_usd)}</span> },
          { key: 'weighted_margin_pct', label: 'Margin', align: 'right', value: (r) => Number(r.weighted_margin_pct), render: (r) => <span className="num">{fmt.pct(r.weighted_margin_pct)}</span> },
          { key: 'otd_pct', label: 'OTD', align: 'right', value: (r) => (r.otd_pct === null ? null : Number(r.otd_pct)), render: (r) => <span className="num">{fmt.pct(r.otd_pct, 0)}</span> },
        ]} />
      {open && <BuyerFormModal open onClose={() => setOpen(false)} />}
    </>
  );
}

export function BuyerDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { can } = useSession();
  const { run, busy } = useAction();
  const { row: b } = useRow<any>('v_buyer_summary', id);
  const [creditEdit, setCredit] = useState<{ limit: number; status: string; note: string } | null>(null);
  const [pay, setPay] = useState<any | null>(null);
  useCrumb(b?.name);
  const { rows: contacts } = useRows<any>('buyer_contacts', { filters: [['buyer_id', 'eq', id]] });
  const { rows: prefs } = useRows<any>('buyer_preferences', { filters: [['buyer_id', 'eq', id]] });
  const { rows: orders } = useRows<any>('v_order_summary', { filters: [['buyer_id', 'eq', id]], order: [['order_date', 'desc']] });
  const { rows: payments } = useRows<any>('payment_references', { filters: [['buyer_id', 'eq', id]], order: [['invoice_date', 'desc']] });
  const { rows: credit } = useRows<any>('buyer_credit_snapshots', { filters: [['buyer_id', 'eq', id]], order: [['as_of', 'desc']] });
  const { rows: amendments } = useRows<any>('order_amendments', { order: [['requested_at', 'desc']] });
  const [tab, setTab] = useState<'profile' | 'credit' | 'orders' | 'profit' | 'amend' | 'perf'>('profile');
  const [edit, setEdit] = useState(false);
  if (!b) return <Empty>Loading buyer…</Empty>;
  const orderIds = new Set(orders.map((o) => o.id));
  const amend = amendments.filter((a) => orderIds.has(a.sales_order_id));
  const nonCancelled = orders.filter((o) => !['cancelled', 'draft'].includes(o.status));
  const amendPerOrder = nonCancelled.length ? amend.filter((a) => a.amendment_type !== 'cancellation').length / nonCancelled.length : 0;
  const cancelRate = orders.length ? (Number(b.orders_cancelled) / orders.filter((o) => o.status !== 'draft').length) * 100 : 0;
  const conversion = b.enquiries_total ? (Number(b.enquiries_won) / Number(b.enquiries_total)) * 100 : null;

  return (
    <>
      <PageHeader title={<>{b.name} <span className="num text-[13px] font-normal text-mute">{b.code}</span></>} subtitle={`${b.country} · ${b.market} · ${b.segment} · customer since ${fmt.date(b.customer_since)} · account manager ${b.account_manager_name ?? '—'}`}
        actions={<><StatusPill status={b.status} />{can('credit.edit') && <button className="btn-secondary" onClick={() => setCredit({ limit: Number(b.fin_credit_limit_usd ?? b.credit_limit_usd), status: b.credit_status ?? 'ok', note: '' })}><Wallet size={14} />Update credit</button>}{can('buyers.edit') && <button className="btn-secondary" onClick={() => setEdit(true)}>Edit</button>}{can('enquiries.create') && <Link className="btn-primary no-underline" to={`/enquiries?new=1&buyer=${b.id}`}>New enquiry</Link>}</>} />
      <KpiStrip>
        <Kpi label="Order value" value={fmt.usdK(b.order_value_usd)} sub={`${b.orders_total} orders`} />
        <Kpi label="Weighted margin" value={fmt.pct(b.weighted_margin_pct)} sub="value-weighted, excl. cancelled" />
        <Kpi label="On-time delivery" value={fmt.pct(b.otd_pct, 0)} sub={`${b.orders_completed} completed`} />
        <Kpi label="Exposure / limit" value={`${fmt.usdK(b.exposure_usd)} / ${fmt.usdK(b.fin_credit_limit_usd ?? b.credit_limit_usd)}`} sub={`headroom ${fmt.usdK(b.headroom_usd)}`} tone={Number(b.headroom_usd) < 0 ? 'bad' : undefined} />
        <Kpi label="Payment" value={b.avg_days_to_pay ? `${b.avg_days_to_pay} d` : '—'} sub={`avg late ${b.avg_days_late_payment ?? '—'} d · overdue ${fmt.usdK(b.overdue_usd)}`} tone={Number(b.overdue_usd) > 0 ? 'warn' : undefined} />
        <Kpi label="Amendments" value={amendPerOrder.toFixed(2)} sub={`per order · ${b.cancellations} cancellations`} />
      </KpiStrip>
      <div className="mt-4">
        <Tabs value={tab} onChange={setTab} tabs={[{ key: 'profile', label: 'Profile' }, { key: 'credit', label: 'Terms & credit' }, { key: 'orders', label: 'Order history', count: orders.length }, { key: 'profit', label: 'Profitability' }, { key: 'amend', label: 'Amendments & cancellations', count: amend.length }, { key: 'perf', label: 'Performance' }]} />
        {tab === 'profile' && (
          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Contacts" bodyClass="p-0">
              <table className="tbl"><thead><tr><th>Name</th><th>Role</th><th>Email</th><th>Phone</th></tr></thead>
                <tbody>{contacts.map((c) => <tr key={c.id}><td>{c.name} {c.is_primary && <span className="text-[11px] text-accent">primary</span>}</td><td>{c.role}</td><td>{c.email}</td><td>{c.phone ?? '—'}</td></tr>)}</tbody></table>
              {!contacts.length && <Empty>No contacts.</Empty>}
            </Panel>
            <Panel title="Preferences & requirements" bodyClass="p-0">
              <ul className="divide-y divide-mute-100">{prefs.map((p) => <li key={p.id} className="flex gap-3 px-4 py-2"><span className="w-24 shrink-0 text-[11.5px] uppercase text-mute">{p.pref_type}</span><span>{p.detail}</span></li>)}</ul>
              {!prefs.length && <Empty>No recorded preferences.</Empty>}
            </Panel>
            <Panel title="Commercial notes"><p className="text-[13px]">{b.notes || '—'}</p><p className="mt-2 text-[12px] text-mute">CRM reference: {b.crm_ref ?? '—'}</p></Panel>
          </div>
        )}
        {tab === 'credit' && (
          <div className="grid gap-4 lg:grid-cols-[1fr_1.4fr]">
            <Panel title="Terms & credit" note={<SourceStamp source="FIN" />}>
              <dl className="kv">
                <dt>Payment terms</dt><dd>{b.payment_term_name} ({b.payment_method}, {b.credit_days} days)</dd>
                <dt>Credit limit</dt><dd className="num">{fmt.usd(b.fin_credit_limit_usd ?? b.credit_limit_usd)}</dd>
                <dt>Outstanding</dt><dd className="num">{fmt.usd(b.outstanding_usd)}</dd>
                <dt>Overdue</dt><dd className="num">{fmt.usd(b.overdue_usd)}</dd>
                <dt>Open orders</dt><dd className="num">{fmt.usd(Number(b.exposure_usd) - Number(b.outstanding_usd ?? 0))}</dd>
                <dt>Exposure</dt><dd className="num">{fmt.usd(b.exposure_usd)} <span className="text-mute">= outstanding + open orders</span></dd>
                <dt>Headroom</dt><dd className="num">{fmt.usd(b.headroom_usd)}</dd>
                <dt>Finance status</dt><dd><StatusPill status={b.credit_status} /> <span className="text-[12px] text-mute">as of {fmt.dateTime(b.credit_as_of)}</span></dd>
                <dt>Late penalty</dt><dd>{b.late_penalty_pct_per_week}% of order value per week late</dd>
              </dl>
              <h3 className="mb-1 mt-4">Credit snapshots</h3>
              <ul className="text-[12px]">{credit.slice(0, 6).map((c) => <li key={c.id} className="num flex justify-between border-b border-mute-100 py-1"><span>{fmt.dateTime(c.as_of)}</span><span>{fmt.usdK(c.outstanding_usd)} out · {fmt.usdK(c.overdue_usd)} overdue · {c.credit_status}</span></li>)}</ul>
            </Panel>
            <Panel title="Invoices & payments" note={<SourceStamp source="FIN" />} bodyClass="p-0 overflow-x-auto">
              <table className="tbl"><thead><tr><th>Invoice</th><th>Invoice date</th><th>Due</th><th className="text-right">Amount</th><th>Paid</th><th className="text-right">Days</th><th>Status</th>{can('credit.edit') && <th />}</tr></thead>
                <tbody>{payments.map((p) => (
                  <tr key={p.id}><td className="num">{p.invoice_no}</td><td className="num">{fmt.date(p.invoice_date)}</td><td className="num">{fmt.date(p.due_date)}</td><td className="num text-right">{fmt.usd(p.amount_usd)}</td>
                    <td className="num">{fmt.date(p.paid_date)}</td><td className="num text-right">{p.paid_date ? Math.round((+new Date(p.paid_date) - +new Date(p.due_date)) / 864e5) : '—'}</td><td><StatusPill status={p.status === 'paid' ? 'done' : p.status === 'overdue' ? 'delayed' : 'pending'} label={p.status} /></td>{can('credit.edit') && <td>{p.status !== 'paid' && <button className="btn-secondary btn-sm" onClick={() => setPay({ ...p, paid_date: new Date().toISOString().slice(0, 10), paid_amount_usd: Number(p.amount_usd) - Number(p.paid_amount_usd) })}>Record payment</button>}</td>}</tr>
                ))}</tbody></table>
              {!payments.length && <Empty>No invoices yet.</Empty>}
            </Panel>
          </div>
        )}
        {tab === 'orders' && (
          <DataTable rows={orders} onRowClick={(r) => nav(`/orders/${r.id}`)} csvName={`orders-${b.code}`} columns={[
            { key: 'order_no', label: 'Order', render: (r) => <span className="num font-medium">{r.order_no}</span> },
            { key: 'buyer_po_no', label: 'Buyer PO' },
            { key: 'categories', label: 'Product' },
            { key: 'total_qty', label: 'Qty', align: 'right', render: (r) => <span className="num">{fmt.num(r.total_qty)}</span> },
            { key: 'total_value_usd', label: 'Value', align: 'right', value: (r) => Number(r.total_value_usd), render: (r) => <span className="num">{fmt.usd(r.total_value_usd)}</span> },
            { key: 'ex_factory_date', label: 'Ex-factory', render: (r) => <span className="num">{fmt.date(r.ex_factory_date)}</span> },
            { key: 'status', label: 'Status', render: (r) => <StatusPill status={r.status} /> },
            { key: 'risk_level', label: 'Risk', render: (r) => <StatusPill status={r.risk_level} /> },
          ]} />
        )}
        {tab === 'profit' && (
          <Panel title="Order profitability" note="Estimated margin = (value − estimated cost incl. commission) ÷ value, from order specs" bodyClass="p-0 overflow-x-auto">
            <table className="tbl"><thead><tr><th>Order</th><th>Product</th><th className="text-right">Value</th><th className="text-right">Est. cost</th><th className="text-right">Margin USD</th><th className="text-right">Margin %</th><th>Status</th></tr></thead>
              <tbody>{nonCancelled.map((o) => (
                <tr key={o.id} className="cursor-pointer" onClick={() => nav(`/orders/${o.id}`)}><td className="num">{o.order_no}</td><td>{o.categories}</td><td className="num text-right">{fmt.usd(o.total_value_usd)}</td><td className="num text-right">{fmt.usd(o.est_cost_usd)}</td>
                  <td className="num text-right">{fmt.usd(Number(o.total_value_usd) - Number(o.est_cost_usd))}</td><td className={`num text-right ${Number(o.est_margin_pct) < 12 ? 'text-bad' : ''}`}>{fmt.pct(o.est_margin_pct)}</td><td><StatusPill status={o.status} /></td></tr>
              ))}</tbody>
              <tfoot><tr><td colSpan={2} className="font-medium">Total</td><td className="num text-right">{fmt.usd(nonCancelled.reduce((a, o) => a + Number(o.total_value_usd), 0))}</td><td className="num text-right">{fmt.usd(nonCancelled.reduce((a, o) => a + Number(o.est_cost_usd), 0))}</td><td className="num text-right">{fmt.usd(nonCancelled.reduce((a, o) => a + Number(o.total_value_usd) - Number(o.est_cost_usd), 0))}</td><td className="num text-right">{fmt.pct(b.weighted_margin_pct)}</td><td /></tr></tfoot>
            </table>
          </Panel>
        )}
        {tab === 'amend' && (
          <DataTable rows={amend.map((a) => ({ ...a, order_no: orders.find((o) => o.id === a.sales_order_id)?.order_no }))} onRowClick={(r) => nav(`/orders/${r.sales_order_id}`)} csvName={`amendments-${b.code}`} columns={[
            { key: 'amendment_no', label: 'Amendment', render: (r) => <span className="num">{r.amendment_no}</span> },
            { key: 'order_no', label: 'Order', render: (r) => <span className="num">{r.order_no}</span> },
            { key: 'amendment_type', label: 'Type', render: (r) => fmt.label(r.amendment_type) },
            { key: 'reason', label: 'Reason' },
            { key: 'requested_at', label: 'Requested', render: (r) => <span className="num">{fmt.date(r.requested_at)}</span> },
            { key: 'status', label: 'Status', render: (r) => <StatusPill status={r.status} /> },
          ]} />
        )}
        {tab === 'perf' && (
          <Panel title="Buyer performance indicators" note="Calculated from order, amendment and payment history">
            <dl className="kv max-w-2xl">
              <dt>On-time delivery</dt><dd>{fmt.pct(b.otd_pct, 0)} of {b.orders_completed} completed orders shipped on or before ex-factory</dd>
              <dt>Average days to pay</dt><dd>{b.avg_days_to_pay ?? '—'} days from invoice ({b.avg_days_late_payment ?? '—'} days late on average vs due date)</dd>
              <dt>Amendment frequency</dt><dd>{amendPerOrder.toFixed(2)} change amendments per order</dd>
              <dt>Cancellation rate</dt><dd>{fmt.pct(cancelRate)} of submitted orders</dd>
              <dt>Enquiry conversion</dt><dd>{conversion === null ? '—' : `${fmt.pct(conversion, 0)} (${b.enquiries_won} of ${b.enquiries_total} enquiries won)`}</dd>
              <dt>Weighted margin</dt><dd>{fmt.pct(b.weighted_margin_pct)}</dd>
            </dl>
          </Panel>
        )}
      </div>
      {edit && <BuyerFormModal open buyer={b} onClose={() => setEdit(false)} />}
      <Modal open={!!creditEdit} title={`Update credit — ${b.name}`} onClose={() => setCredit(null)}
        footer={<><button className="btn-secondary" onClick={() => setCredit(null)}>Cancel</button><button className="btn-primary" disabled={busy || !creditEdit?.note.trim() || !(Number(creditEdit?.limit) >= 0)} onClick={async () => { if (await run('update_buyer_credit', { buyer_id: b.id, credit_limit_usd: creditEdit!.limit, credit_status: creditEdit!.status, note: creditEdit!.note }, 'Credit position updated')) setCredit(null); }}>Save</button></>}>
        {creditEdit && <div className="grid grid-cols-2 gap-3">
          <Field label="Credit limit (USD)"><input className="input num" type="number" step={10000} value={creditEdit.limit} onChange={(e) => setCredit({ ...creditEdit, limit: Number(e.target.value) })} /></Field>
          <Field label="Credit status"><select className="input" value={creditEdit.status} onChange={(e) => setCredit({ ...creditEdit, status: e.target.value })}><option value="ok">OK</option><option value="watch">WATCH</option><option value="hold">HOLD</option></select></Field>
          <Field label="Reason (required)" className="col-span-2" hint="Recorded on the buyer and in the audit log"><textarea className="input h-16 py-1.5" value={creditEdit.note} onChange={(e) => setCredit({ ...creditEdit, note: e.target.value })} /></Field>
        </div>}
      </Modal>
      <Modal open={!!pay} title={`Record payment — ${pay?.invoice_no}`} onClose={() => setPay(null)}
        footer={<><button className="btn-secondary" onClick={() => setPay(null)}>Cancel</button><button className="btn-primary" disabled={busy || !(Number(pay?.paid_amount_usd) > 0)} onClick={async () => { if (await run('update_payment_status', { id: pay.id, paid_date: pay.paid_date, paid_amount_usd: pay.paid_amount_usd }, 'Payment recorded')) setPay(null); }}>Record payment</button></>}>
        {pay && <div className="grid grid-cols-2 gap-3">
          <Field label="Amount received (USD)"><input className="input num" type="number" step="0.01" value={pay.paid_amount_usd} onChange={(e) => setPay({ ...pay, paid_amount_usd: Number(e.target.value) })} /></Field>
          <Field label="Value date"><input className="input num" type="date" value={pay.paid_date} onChange={(e) => setPay({ ...pay, paid_date: e.target.value })} /></Field>
        </div>}
      </Modal>
    </>
  );
}
