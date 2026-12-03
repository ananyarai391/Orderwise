import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bar as RBar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis, Legend } from 'recharts';
import { useRows } from '@/app/hooks';
import { useSession } from '@/app/session';
import { DataTable } from '@/components/DataTable';
import { Field, PageHeader, Panel, Tabs, Empty } from '@/components/ui';
import { fmt } from '@/lib/format';
import { addDays, diffDays, todayIso } from '@/domain/dates';

type RTab = 'revenue' | 'profit' | 'payment' | 'amend' | 'otd' | 'ageing' | 'factory' | 'sales';
const AX = { tick: { fontSize: 11, fill: '#8A8580' }, axisLine: { stroke: '#D9D5CE' }, tickLine: false } as const;
const monthKey = (d: string) => String(d).slice(0, 7);
const monthLabel = (k: string) => new Date(`${k}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });

export function Reports() {
  const nav = useNavigate();
  const canExport = useSession().can('reports.export');
  const [tab, setTab] = useState<RTab>('revenue');
  const [period, setPeriod] = useState('365');
  const [market, setMarket] = useState('');
  const { rows: allOrders } = useRows<any>('v_order_summary');
  const { rows: buyers } = useRows<any>('v_buyer_summary');
  const { rows: payments } = useRows<any>('payment_references');
  const { rows: amends } = useRows<any>('order_amendments');
  const { rows: enquiries } = useRows<any>('v_enquiry_summary');
  const { rows: quotes } = useRows<any>('v_quotation_summary', { filters: [['status', 'neq', 'superseded']] });
  const { rows: allocs } = useRows<any>('order_allocations', { filters: [['status', 'in', ['sent_to_ppc', 'confirmed']]] });
  const { rows: factories } = useRows<any>('factories', { order: [['code', 'asc']] });
  const { rows: users } = useRows<any>('profiles');

  const since = period === 'all' ? '0000-00-00' : addDays(todayIso(), -Number(period));
  const orders = useMemo(() => allOrders.filter((o) => o.order_date >= since && (!market || o.market === market) && o.status !== 'draft'), [allOrders, since, market]);
  const live = orders.filter((o) => o.status !== 'cancelled');

  const byBuyer = useMemo(() => buyers.filter((b) => !market || b.market === market).map((b) => {
    const os = live.filter((o) => o.buyer_id === b.id);
    const value = os.reduce((a, o) => a + Number(o.total_value_usd), 0);
    const cost = os.reduce((a, o) => a + Number(o.est_cost_usd), 0);
    const shipped = os.filter((o) => ['shipped', 'closed'].includes(o.status));
    const pays = payments.filter((p) => p.buyer_id === b.id);
    const paid = pays.filter((p) => p.paid_date);
    const am = amends.filter((a) => orders.some((o) => o.id === a.sales_order_id && o.buyer_id === b.id));
    const cancelled = orders.filter((o) => o.buyer_id === b.id && o.status === 'cancelled').length;
    return {
      qty_ordered: os.reduce((a, o) => a + Number(o.total_qty), 0), qty_shipped: shipped.reduce((a, o) => a + Number(o.total_qty), 0),
      id: b.id, name: b.name, market: b.market, orders: os.length, value, shipped_value: shipped.reduce((a, o) => a + Number(o.total_value_usd), 0), margin: value ? ((value - cost) / value) * 100 : null, margin_usd: value - cost,
      otd: shipped.length ? (shipped.filter((o) => o.shipped_on_time).length / shipped.length) * 100 : null, shipped: shipped.length,
      invoices: pays.length, avg_days_to_pay: paid.length ? paid.reduce((a, p) => a + diffDays(p.paid_date, p.invoice_date), 0) / paid.length : null,
      avg_days_late: paid.length ? paid.reduce((a, p) => a + Math.max(0, diffDays(p.paid_date, p.due_date)), 0) / paid.length : null,
      on_time_payment: paid.length ? (paid.filter((p) => p.paid_date <= p.due_date).length / paid.length) * 100 : null,
      overdue: pays.filter((p) => p.status === 'overdue').reduce((a, p) => a + Number(p.amount_usd) - Number(p.paid_amount_usd), 0),
      amendments: am.filter((a) => a.amendment_type !== 'cancellation').length, amend_per_order: os.length ? am.filter((a) => a.amendment_type !== 'cancellation').length / os.length : null,
      cancellations: cancelled, cancel_rate: os.length + cancelled ? (cancelled / (os.length + cancelled)) * 100 : null, credit_status: b.credit_status,
    };
  }).filter((b) => b.orders || b.invoices || b.cancellations), [buyers, live, orders, payments, amends, market]);

  const monthly = useMemo(() => {
    const m = new Map<string, any>();
    const get = (k: string) => m.get(k) ?? m.set(k, { k, intake: 0, orders: 0, shipped: 0, ontime: 0, cancelled: 0, amendments: 0 }).get(k);
    for (const o of orders) { const r = get(monthKey(o.order_date)); r.intake += Number(o.total_value_usd) / 1000; r.orders++; if (o.status === 'cancelled') r.cancelled++; }
    for (const o of live.filter((x) => ['shipped', 'closed'].includes(x.status))) { const r = get(monthKey(o.ex_factory_date)); r.shipped++; if (o.shipped_on_time) r.ontime++; }
    for (const a of amends.filter((x) => orders.some((o) => o.id === x.sales_order_id))) get(monthKey(a.requested_at)).amendments++;
    return [...m.values()].sort((a, b) => a.k.localeCompare(b.k)).map((r) => ({ ...r, month: monthLabel(r.k), otd: r.shipped ? Math.round((r.ontime / r.shipped) * 100) : null, intake: Math.round(r.intake) }));
  }, [orders, live, amends]);

  const ageing = useMemo(() => {
    const buckets = [['0–30 d', 0, 30], ['31–60 d', 31, 60], ['61–90 d', 61, 90], ['> 90 d', 91, 99999]] as const;
    const active = allOrders.filter((o) => ['pending_approval', 'confirmed', 'in_production', 'on_hold'].includes(o.status));
    return buckets.map(([l, lo, hi]) => {
      const os = active.filter((o) => { const age = diffDays(todayIso(), o.order_date); return age >= lo && age <= hi; });
      const enq = enquiries.filter((e) => ['new', 'costing', 'quoted'].includes(e.status) && e.age_days >= lo && e.age_days <= hi);
      const qs = quotes.filter((q) => ['pending_approval', 'approved', 'sent'].includes(q.status)).filter((q) => { const a = diffDays(todayIso(), String(q.created_at).slice(0, 10)); return a >= lo && a <= hi; });
      return { bucket: l, orders: os.length, order_value: os.reduce((a, o) => a + Number(o.total_value_usd), 0), enquiries: enq.length, quotations: qs.length };
    });
  }, [allOrders, enquiries, quotes]);

  const byFactory = useMemo(() => factories.map((f) => {
    const al = allocs.filter((a) => a.factory_id === f.id && live.some((o) => o.id === a.sales_order_id));
    const os = live.filter((o) => al.some((a) => a.sales_order_id === o.id));
    const shipped = os.filter((o) => ['shipped', 'closed'].includes(o.status));
    return { id: f.id, name: f.name, orders: os.length, qty: al.reduce((a, x) => a + Number(x.quantity), 0), sah: al.reduce((a, x) => a + Number(x.sah), 0),
      value: os.reduce((a, o) => a + Number(o.total_value_usd), 0), overrides: al.filter((x) => !x.is_recommended).length,
      otd: shipped.length ? (shipped.filter((o) => o.shipped_on_time).length / shipped.length) * 100 : null, at_risk: os.filter((o) => ['high', 'critical'].includes(o.risk_level)).length };
  }), [factories, allocs, live]);

  const bySales = useMemo(() => users.map((u) => {
    const os = orders.filter((o) => enquiries.find((e) => e.id === o.enquiry_id)?.owner_id === u.id);
    const enq = enquiries.filter((e) => e.owner_id === u.id && e.received_on >= since);
    const won = enq.filter((e) => e.status === 'won').length;
    const decided = enq.filter((e) => ['won', 'lost', 'dropped'].includes(e.status)).length;
    return { id: u.id, name: u.full_name, enquiries: enq.length, won, conversion: decided ? (won / decided) * 100 : null, orders: os.length, value: os.reduce((a, o) => a + Number(o.total_value_usd), 0) };
  }).filter((x) => x.enquiries || x.orders), [users, orders, enquiries, since]);

  const totalQty = live.reduce((a, o) => a + Number(o.total_qty), 0);
  const totalShippedQty = live.filter((o) => ['shipped', 'closed'].includes(o.status)).reduce((a, o) => a + Number(o.total_qty), 0);

  return (
    <>
      <PageHeader title="Buyer intelligence & reports" subtitle="Buyer intelligence calculated from orders, amendments, allocations and payment history."
        actions={<>
          <Field label="Period (order date)"><select className="input h-7 w-40" value={period} onChange={(e) => setPeriod(e.target.value)}><option value="90">Last 90 days</option><option value="180">Last 6 months</option><option value="365">Last 12 months</option><option value="all">All time</option></select></Field>
          <Field label="Market"><select className="input h-7 w-28" value={market} onChange={(e) => setMarket(e.target.value)}><option value="">All</option>{['EU', 'UK', 'US'].map((m) => <option key={m}>{m}</option>)}</select></Field>
        </>} />
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'revenue', label: 'Quantity by buyer' }, { key: 'profit', label: 'Order profitability' }, { key: 'payment', label: 'Payment behaviour' }, { key: 'amend', label: 'Amendments & cancellations' },
        { key: 'otd', label: 'On-time delivery' }, { key: 'ageing', label: 'Order ageing' }, { key: 'factory', label: 'Factory allocation' }, { key: 'sales', label: 'Sales performance' },
      ]} />
      {tab === 'revenue' && (
        <div className="space-y-4">
          <Panel title="Quantity ordered vs shipped by buyer" note={`Pieces · ${fmt.num(totalQty)} ordered, ${fmt.num(totalShippedQty)} shipped across ${live.length} orders (cancelled orders excluded)`}>
            {byBuyer.length ? <div className="h-[280px]"><ResponsiveContainer><BarChart data={[...byBuyer].sort((a, b) => b.qty_ordered - a.qty_ordered).map((b) => ({ name: b.name.split(' ')[0], ordered: b.qty_ordered, shipped: b.qty_shipped }))} margin={{ left: 0, right: 4 }}>
              <CartesianGrid stroke="#E8E5DF" vertical={false} /><XAxis dataKey="name" {...AX} /><YAxis {...AX} axisLine={false} tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))} /><Tooltip formatter={(v: number) => `${fmt.num(v)} pcs`} contentStyle={{ fontSize: 12 }} /><Legend wrapperStyle={{ fontSize: 11 }} />
              <RBar dataKey="ordered" name="Qty ordered" fill="#46627A" /><RBar dataKey="shipped" name="Qty shipped" fill="#B4532A" /></BarChart></ResponsiveContainer></div> : <Empty>No orders in period.</Empty>}
          </Panel>
          <DataTable rows={byBuyer} exportable={canExport} csvName="buyer-quantity" onRowClick={(r) => nav(`/buyers/${r.id}`)} initialSort={{ key: 'qty_ordered', dir: 'desc' }} columns={[
            { key: 'name', label: 'Buyer' }, { key: 'market', label: 'Market' },
            { key: 'orders', label: 'Orders', align: 'right', render: (r) => <span className="num">{r.orders}</span> },
            { key: 'qty_ordered', label: 'Qty ordered (pcs)', align: 'right', render: (r) => <span className="num">{fmt.num(r.qty_ordered)}</span> },
            { key: 'share', label: 'Share of qty', align: 'right', value: (r) => (totalQty ? (r.qty_ordered / totalQty) * 100 : 0), render: (r) => <span className="num">{totalQty ? fmt.pct((r.qty_ordered / totalQty) * 100) : '—'}</span> },
            { key: 'qty_shipped', label: 'Qty shipped (pcs)', align: 'right', render: (r) => <span className="num">{fmt.num(r.qty_shipped)}</span> },
            { key: 'qty_open', label: 'Still to ship (pcs)', align: 'right', value: (r) => r.qty_ordered - r.qty_shipped, render: (r) => <span className="num">{fmt.num(r.qty_ordered - r.qty_shipped)}</span> },
            { key: 'shipped_pct', label: 'Shipped %', align: 'right', value: (r) => (r.qty_ordered ? (r.qty_shipped / r.qty_ordered) * 100 : 0), render: (r) => <span className="num">{r.qty_ordered ? fmt.pct((r.qty_shipped / r.qty_ordered) * 100, 0) : '—'}</span> },
          ]} />
        </div>
      )}
      {tab === 'profit' && (
        <div className="space-y-4">
          <Panel title="Margin by buyer" note="Value-weighted estimated margin (incl. commission) — floor 12%">
            <div className="h-[240px]"><ResponsiveContainer><BarChart data={byBuyer.filter((b) => b.margin !== null).map((b) => ({ name: b.name.split(' ')[0], margin: Number(b.margin!.toFixed(1)) }))} margin={{ left: -10 }}>
              <CartesianGrid stroke="#E8E5DF" vertical={false} /><XAxis dataKey="name" {...AX} /><YAxis {...AX} axisLine={false} unit="%" /><Tooltip contentStyle={{ fontSize: 12 }} /><RBar dataKey="margin" fill="#B4532A" /></BarChart></ResponsiveContainer></div>
          </Panel>
          <DataTable rows={live} exportable={canExport} csvName="order-profitability" onRowClick={(r) => nav(`/orders/${r.id}`)} initialSort={{ key: 'est_margin_pct', dir: 'asc' }}
            filters={[{ key: 'band', label: 'Margin band', options: [{ value: 'crit', label: '< 8%' }, { value: 'low', label: '8–12%' }, { value: 'ok', label: '≥ 12%' }], match: (r, v) => { const m = Number(r.est_margin_pct); return v === 'crit' ? m < 8 : v === 'low' ? m >= 8 && m < 12 : m >= 12; } }]}
            columns={[
              { key: 'order_no', label: 'Order', render: (r) => <span className="num">{r.order_no}</span> }, { key: 'buyer_name', label: 'Buyer' }, { key: 'categories', label: 'Product' },
              { key: 'total_value_usd', label: 'Value', align: 'right', value: (r) => Number(r.total_value_usd), render: (r) => <span className="num">{fmt.usd(r.total_value_usd)}</span> },
              { key: 'est_cost_usd', label: 'Est. cost', align: 'right', value: (r) => Number(r.est_cost_usd), render: (r) => <span className="num">{fmt.usd(r.est_cost_usd)}</span> },
              { key: 'm_usd', label: 'Margin $', align: 'right', value: (r) => Number(r.total_value_usd) - Number(r.est_cost_usd), render: (r) => <span className="num">{fmt.usd(Number(r.total_value_usd) - Number(r.est_cost_usd))}</span> },
              { key: 'est_margin_pct', label: 'Margin %', align: 'right', value: (r) => Number(r.est_margin_pct), render: (r) => <span className={`num ${Number(r.est_margin_pct) < 12 ? 'text-bad' : ''}`}>{fmt.pct(r.est_margin_pct)}</span> },
              { key: 'status', label: 'Status', render: (r) => fmt.label(r.status) },
            ]} />
        </div>
      )}
      {tab === 'payment' && (
        <DataTable rows={byBuyer.filter((b) => b.invoices)} exportable={canExport} csvName="payment-behaviour" onRowClick={(r) => nav(`/buyers/${r.id}`)} initialSort={{ key: 'avg_days_late', dir: 'desc' }} columns={[
          { key: 'name', label: 'Buyer' }, { key: 'credit_status', label: 'Finance status', render: (r) => fmt.label(r.credit_status) },
          { key: 'invoices', label: 'Invoices', align: 'right', render: (r) => <span className="num">{r.invoices}</span> },
          { key: 'avg_days_to_pay', label: 'Avg days to pay', align: 'right', render: (r) => <span className="num">{r.avg_days_to_pay === null ? '—' : r.avg_days_to_pay.toFixed(1)}</span> },
          { key: 'avg_days_late', label: 'Avg days late', align: 'right', render: (r) => <span className={`num ${(r.avg_days_late ?? 0) > 7 ? 'text-bad' : ''}`}>{r.avg_days_late === null ? '—' : r.avg_days_late.toFixed(1)}</span> },
          { key: 'on_time_payment', label: 'Paid on time', align: 'right', render: (r) => <span className="num">{fmt.pct(r.on_time_payment, 0)}</span> },
          { key: 'overdue', label: 'Overdue', align: 'right', render: (r) => <span className={`num ${r.overdue > 0 ? 'text-bad' : ''}`}>{fmt.usd(r.overdue)}</span> },
        ]} />
      )}
      {tab === 'amend' && (
        <div className="space-y-4">
          <Panel title="Amendments and cancellations by month">
            {monthly.length ? <div className="h-[240px]"><ResponsiveContainer><BarChart data={monthly} margin={{ left: -16 }}><CartesianGrid stroke="#E8E5DF" vertical={false} /><XAxis dataKey="month" {...AX} /><YAxis {...AX} axisLine={false} allowDecimals={false} /><Tooltip contentStyle={{ fontSize: 12 }} /><Legend wrapperStyle={{ fontSize: 11 }} />
              <RBar dataKey="amendments" name="Amendments" fill="#46627A" /><RBar dataKey="cancelled" name="Cancelled orders" fill="#A33A2E" /></BarChart></ResponsiveContainer></div> : <Empty>No data.</Empty>}
          </Panel>
          <DataTable rows={byBuyer} exportable={canExport} csvName="amendments-cancellations" onRowClick={(r) => nav(`/buyers/${r.id}`)} initialSort={{ key: 'amend_per_order', dir: 'desc' }} columns={[
            { key: 'name', label: 'Buyer' }, { key: 'orders', label: 'Orders', align: 'right', render: (r) => <span className="num">{r.orders}</span> },
            { key: 'amendments', label: 'Amendments', align: 'right', render: (r) => <span className="num">{r.amendments}</span> },
            { key: 'amend_per_order', label: 'Per order', align: 'right', render: (r) => <span className="num">{r.amend_per_order === null ? '—' : r.amend_per_order.toFixed(2)}</span> },
            { key: 'cancellations', label: 'Cancellations', align: 'right', render: (r) => <span className="num">{r.cancellations}</span> },
            { key: 'cancel_rate', label: 'Cancel rate', align: 'right', render: (r) => <span className="num">{fmt.pct(r.cancel_rate)}</span> },
          ]} />
        </div>
      )}
      {tab === 'otd' && (
        <div className="space-y-4">
          <Panel title="On-time delivery by month of ex-factory" note="On time = shipment milestone on or before planned ex-factory">
            {monthly.some((m) => m.shipped) ? <div className="h-[240px]"><ResponsiveContainer><LineChart data={monthly.filter((m) => m.shipped)} margin={{ left: -10 }}><CartesianGrid stroke="#E8E5DF" vertical={false} /><XAxis dataKey="month" {...AX} /><YAxis {...AX} axisLine={false} domain={[0, 100]} unit="%" /><Tooltip contentStyle={{ fontSize: 12 }} />
              <Line dataKey="otd" name="OTD %" stroke="#B4532A" strokeWidth={2} dot={{ r: 3 }} /></LineChart></ResponsiveContainer></div> : <Empty>No shipments in period.</Empty>}
          </Panel>
          <DataTable rows={byBuyer.filter((b) => b.shipped)} exportable={canExport} csvName="otd-by-buyer" columns={[
            { key: 'name', label: 'Buyer' }, { key: 'shipped', label: 'Shipped orders', align: 'right', render: (r) => <span className="num">{r.shipped}</span> },
            { key: 'otd', label: 'OTD', align: 'right', render: (r) => <span className={`num ${(r.otd ?? 100) < 85 ? 'text-bad' : ''}`}>{fmt.pct(r.otd, 0)}</span> },
          ]} />
        </div>
      )}
      {tab === 'ageing' && (
        <Panel title="Ageing" note="Active orders by days since order date; open enquiries and live quotations by age" bodyClass="p-0">
          <table className="tbl"><thead><tr><th>Age</th><th className="text-right">Active orders</th><th className="text-right">Order value</th><th className="text-right">Open enquiries</th><th className="text-right">Live quotations</th></tr></thead>
            <tbody>{ageing.map((a) => <tr key={a.bucket}><td>{a.bucket}</td><td className="num text-right">{a.orders}</td><td className="num text-right">{fmt.usd(a.order_value)}</td><td className="num text-right">{a.enquiries}</td><td className="num text-right">{a.quotations}</td></tr>)}</tbody></table>
        </Panel>
      )}
      {tab === 'factory' && (
        <DataTable rows={byFactory} exportable={canExport} csvName="factory-allocation" columns={[
          { key: 'name', label: 'Factory' }, { key: 'orders', label: 'Orders', align: 'right', render: (r) => <span className="num">{r.orders}</span> },
          { key: 'qty', label: 'Allocated qty', align: 'right', render: (r) => <span className="num">{fmt.num(r.qty)}</span> },
          { key: 'sah', label: 'SAH', align: 'right', render: (r) => <span className="num">{fmt.num(r.sah)}</span> },
          { key: 'value', label: 'Order value', align: 'right', render: (r) => <span className="num">{fmt.usd(r.value)}</span> },
          { key: 'overrides', label: 'Overrides', align: 'right', render: (r) => <span className="num">{r.overrides}</span> },
          { key: 'otd', label: 'OTD', align: 'right', render: (r) => <span className="num">{fmt.pct(r.otd, 0)}</span> },
          { key: 'at_risk', label: 'At risk now', align: 'right', render: (r) => <span className={`num ${r.at_risk ? 'text-bad' : ''}`}>{r.at_risk}</span> },
        ]} />
      )}
      {tab === 'sales' && (
        <div className="space-y-4">
          <Panel title="Order intake by month" note="USD thousands, by order date">
            {monthly.length ? <div className="h-[240px]"><ResponsiveContainer><BarChart data={monthly} margin={{ left: -6 }}><CartesianGrid stroke="#E8E5DF" vertical={false} /><XAxis dataKey="month" {...AX} /><YAxis {...AX} axisLine={false} /><Tooltip formatter={(v: number) => `$${v}k`} contentStyle={{ fontSize: 12 }} /><RBar dataKey="intake" name="Intake" fill="#46627A" /></BarChart></ResponsiveContainer></div> : <Empty>No data.</Empty>}
          </Panel>
          <DataTable rows={bySales} exportable={canExport} csvName="sales-performance" columns={[
            { key: 'name', label: 'Merchandiser / owner' }, { key: 'enquiries', label: 'Enquiries', align: 'right', render: (r) => <span className="num">{r.enquiries}</span> },
            { key: 'won', label: 'Won', align: 'right', render: (r) => <span className="num">{r.won}</span> },
            { key: 'conversion', label: 'Conversion', align: 'right', render: (r) => <span className="num">{fmt.pct(r.conversion, 0)}</span> },
            { key: 'orders', label: 'Orders (from enquiries)', align: 'right', render: (r) => <span className="num">{r.orders}</span> },
            { key: 'value', label: 'Order value', align: 'right', render: (r) => <span className="num">{fmt.usd(r.value)}</span> },
          ]} />
        </div>
      )}
    </>
  );
}
