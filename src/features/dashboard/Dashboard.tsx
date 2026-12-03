import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, ArrowRight, BadgeCheck, CalendarClock, ClipboardList, Factory, Inbox, Plus, TrendingUp } from 'lucide-react';
import { useRows } from '@/app/hooks';
import { useSession } from '@/app/session';
import { fmt } from '@/lib/format';
import { AXIS, C, TOOLTIP } from '@/lib/chart';
import { Bar, Empty, Kpi, KpiStrip, Panel, Pill, Segmented, SkeletonRows, StatusPill } from '@/components/ui';
import { SourceStamp } from '@/components/SourceStamp';
import { addDays, todayIso, weekStart } from '@/domain/dates';

export const ACTIVE = ['pending_approval', 'confirmed', 'in_production', 'on_hold'];
const DONE = ['shipped', 'closed'];
const STATUS_ORDER = ['draft', 'pending_approval', 'confirmed', 'in_production', 'on_hold', 'shipped', 'closed', 'cancelled'];
const STATUS_COLOR: Record<string, string> = { draft: '#CBD3DE', pending_approval: C.sand, confirmed: C.sky, in_production: C.teal, on_hold: '#E3A86B', shipped: C.green, closed: C.slate, cancelled: '#E39A92' };
const monthLabel = (k: string) => new Date(`${k}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export function Dashboard() {
  const nav = useNavigate();
  const { rank, user, can } = useSession();
  const money = can('orders.view_commercial');
  const [market, setMarket] = useState<'all' | 'EU' | 'UK' | 'US'>('all');
  const [months, setMonths] = useState(12);
  const { rows: allOrders, loading } = useRows<any>('v_order_summary');
  const { rows: buyers } = useRows<any>('v_buyer_summary');
  const { rows: enquiries } = useRows<any>('v_enquiry_summary', undefined, can('enquiries.view'));
  const { rows: quotes } = useRows<any>('v_quotation_summary', { filters: [['status', 'neq', 'superseded']] }, can('quotations.view'));
  const { rows: approvals } = useRows<any>('v_approval_inbox', { filters: [['status', 'eq', 'pending']] }, can('approvals.view'));
  const { rows: escalations } = useRows<any>('v_escalation_summary', { filters: [['status', 'neq', 'resolved']] }, can('escalations.view'));
  const { rows: load } = useRows<any>('v_factory_week_load', { filters: [['week_start', 'gte', weekStart(todayIso())], ['week_start', 'lt', addDays(weekStart(todayIso()), 28)]] });
  const { rows: factories } = useRows<any>('factories', { order: [['code', 'asc']] });

  const orders = useMemo(() => allOrders.filter((o) => market === 'all' || o.market === market), [allOrders, market]);

  const k = useMemo(() => {
    const active = orders.filter((o) => ACTIVE.includes(o.status));
    const done = orders.filter((o) => DONE.includes(o.status));
    const atRisk = active.filter((o) => ['high', 'critical'].includes(o.risk_level));
    const value = active.reduce((a, o) => a + Number(o.total_value_usd), 0);
    const liveQuotes = quotes.filter((q) => ['pending_approval', 'approved', 'sent'].includes(q.status) && (market === 'all' || buyers.find((b) => b.id === q.buyer_id)?.market === market));
    return {
      bookValue: value, bookQty: active.reduce((a, o) => a + Number(o.total_qty), 0),
      margin: value ? (active.reduce((a, o) => a + Number(o.total_value_usd) - Number(o.est_cost_usd), 0) / value) * 100 : null,
      active: active.length, inProd: active.filter((o) => o.status === 'in_production').length,
      pending: orders.filter((o) => o.status === 'pending_approval').length,
      atRisk: atRisk.length, valueAtRisk: atRisk.reduce((a, o) => a + Number(o.total_value_usd), 0), watch: active.filter((o) => o.risk_level === 'medium').length,
      otd: done.length ? (done.filter((o) => o.shipped_on_time).length / done.length) * 100 : null, completed: done.length,
      openEnq: enquiries.filter((e) => ['new', 'costing', 'quoted'].includes(e.status)).length,
      quoteValue: liveQuotes.reduce((a, q) => a + Number(q.fob_usd) * q.quantity, 0), quotes: liveQuotes.length,
    };
  }, [orders, quotes, enquiries, buyers, market]);

  const trend = useMemo(() => {
    const keys = Array.from({ length: months }, (_, i) => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - (months - 1 - i)); return d.toISOString().slice(0, 7); });
    return keys.map((key) => {
      const intake = orders.filter((o) => String(o.order_date).slice(0, 7) === key && o.status !== 'cancelled' && o.status !== 'draft');
      const shipped = orders.filter((o) => DONE.includes(o.status) && String(o.ex_factory_date).slice(0, 7) === key);
      return {
        month: monthLabel(key),
        intake: money ? Math.round(intake.reduce((a, o) => a + Number(o.total_value_usd), 0) / 1000) : intake.reduce((a, o) => a + Number(o.total_qty), 0),
        shipped: money ? Math.round(shipped.reduce((a, o) => a + Number(o.total_value_usd), 0) / 1000) : shipped.reduce((a, o) => a + Number(o.total_qty), 0),
      };
    });
  }, [orders, months, money]);
  const trendTotal = trend.reduce((a, t) => a + t.intake, 0);

  const statusDist = useMemo(() => STATUS_ORDER.map((s) => {
    const os = orders.filter((o) => o.status === s);
    return { status: s, count: os.length, value: os.reduce((a, o) => a + Number(o.total_value_usd), 0) };
  }).filter((s) => s.count), [orders]);
  const maxCount = Math.max(1, ...statusDist.map((s) => s.count));

  const atRiskOrders = orders.filter((o) => ACTIVE.includes(o.status) && ['critical', 'high', 'medium'].includes(o.risk_level))
    .sort((a, b) => ({ critical: 3, high: 2, medium: 1 } as any)[b.risk_level] - ({ critical: 3, high: 2, medium: 1 } as any)[a.risk_level] || b.projected_slip_days - a.projected_slip_days).slice(0, 7);
  const upcoming = orders.filter((o) => ['confirmed', 'in_production', 'on_hold'].includes(o.status) && o.ex_factory_date <= addDays(todayIso(), 30))
    .sort((a, b) => a.ex_factory_date.localeCompare(b.ex_factory_date)).slice(0, 8);

  const myApprovals = approvals.filter((a) => can('approvals.approve') && rank >= ({ sales_manager: 2, head_of_sales: 3 } as Record<string, number>)[a.required_role] && a.requested_by !== user?.id);
  const approvalList = can('approvals.approve') ? myApprovals : approvals.filter((a) => a.requested_by === user?.id);

  const buyerRows = useMemo(() => buyers.filter((b) => market === 'all' || b.market === market).map((b) => {
    const act = orders.filter((o) => o.buyer_id === b.id && ACTIVE.includes(o.status));
    return { ...b, book: act.reduce((a, o) => a + Number(o.total_value_usd), 0), qty: act.reduce((a, o) => a + Number(o.total_qty), 0), act: act.length, risk: act.filter((o) => ['high', 'critical'].includes(o.risk_level)).length };
  }).filter((b) => b.act > 0).sort((a, b) => b.book - a.book).slice(0, 8), [buyers, orders, market]);
  const maxBook = Math.max(1, ...buyerRows.map((b) => b.book));

  const factoryRows = factories.map((f) => {
    const wk = load.filter((l) => l.factory_id === f.id);
    const avail = wk.reduce((a, w) => a + Number(w.available_minutes), 0);
    return { ...f, load: avail ? (wk.reduce((a, w) => a + Number(w.committed_minutes), 0) / avail) * 100 : 0 };
  });

  const actions = useMemo(() => {
    const out: { tone: 'bad' | 'warn' | 'info'; text: string; to: string }[] = [];
    for (const e of escalations.filter((x) => x.is_overdue)) out.push({ tone: 'bad', text: `${e.esc_no} to ${e.to_department} is overdue — ${e.order_no}`, to: `/escalations?id=${e.id}` });
    for (const o of orders.filter((x) => ['confirmed', 'in_production'].includes(x.status) && !x.factory_code && x.days_to_ex_factory <= 60)) out.push({ tone: 'warn', text: `${o.order_no} has no factory allocation (ex-factory in ${o.days_to_ex_factory} d)`, to: `/allocation?order=${o.id}` });
    for (const q of quotes.filter((x) => ['approved', 'sent'].includes(x.status) && x.valid_until <= addDays(todayIso(), 7))) out.push({ tone: 'info', text: `${q.quote_no} r${q.revision_no} for ${q.buyer_name} expires ${fmt.date(q.valid_until)}`, to: `/quotations/${q.id}` });
    for (const e of enquiries.filter((x) => x.status === 'new' && x.age_days >= 3)) out.push({ tone: 'info', text: `${e.enquiry_no} (${e.buyer_name}) waiting ${e.age_days} days for costing`, to: `/enquiries/${e.id}` });
    for (const b of buyers.filter((x) => x.credit_status === 'hold' && x.orders_active > 0)) out.push({ tone: 'bad', text: `${b.name} is on credit hold with ${b.orders_active} open order(s)`, to: `/buyers/${b.id}` });
    return out;
  }, [escalations, orders, quotes, enquiries, buyers]);

  const v = (n: number) => (money ? fmt.usdK(n) : '—');

  return (
    <>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-[12px] font-medium text-mute">{new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div>
          <h1 className="mt-0.5 text-[22px]">{greeting()}, {user?.full_name.split(' ')[0]}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented value={market} onChange={setMarket} options={[{ value: 'all', label: 'All markets' }, { value: 'EU', label: 'EU' }, { value: 'UK', label: 'UK' }, { value: 'US', label: 'US' }]} />
          {can('enquiries.create') && <Link className="btn-secondary no-underline hover:no-underline" to="/enquiries?new=1"><Plus size={14} />Enquiry</Link>}
          {can('orders.create') && <Link className="btn-primary no-underline hover:no-underline" to="/orders/new"><Plus size={14} />Register buyer PO</Link>}
        </div>
      </div>

      {loading ? <div className="panel"><SkeletonRows rows={2} cols={6} /></div> : (
        <KpiStrip cols={can('enquiries.view', 'quotations.view') ? 6 : 5}>
          <Kpi label="Order book" value={money ? fmt.usdK(k.bookValue) : fmt.num(k.bookQty)} sub={money ? `${fmt.num(k.bookQty)} pcs · margin ${fmt.pct(k.margin)}` : 'pieces on order'} onClick={() => nav('/orders?status=active')} />
          <Kpi label="Active orders" value={k.active} sub={`${k.inProd} in production`} onClick={() => nav('/orders?status=active')} />
          <Kpi label="Awaiting approval" value={k.pending} sub={can('approvals.view') ? `${approvals.length} approval request(s)` : 'orders pending sign-off'} tone={k.pending ? 'warn' : undefined} onClick={can('approvals.view') ? () => nav('/approvals') : undefined} />
          <Kpi label="At risk" value={k.atRisk} sub={money ? `${fmt.usdK(k.valueAtRisk)} · ${k.watch} on watch` : `${k.watch} on watch`} tone={k.atRisk ? 'bad' : 'ok'} onClick={can('control_tower.view') ? () => nav('/control-tower') : undefined} />
          {can('enquiries.view', 'quotations.view') && <Kpi label="Pipeline" value={`${k.openEnq} · ${k.quotes}`} sub={money ? `enquiries · quotes worth ${fmt.usdK(k.quoteValue)}` : 'enquiries · live quotes'} onClick={can('enquiries.view') ? () => nav('/enquiries') : undefined} />}
          <Kpi label="On-time delivery" value={fmt.pct(k.otd, 0)} sub={`${k.completed} completed orders`} tone={k.otd !== null && k.otd < 85 ? 'warn' : 'ok'} onClick={can('reports.view') ? () => nav('/reports') : undefined} />
        </KpiStrip>
      )}

      <div className="mt-4 grid gap-4 xl:grid-cols-12">
        <Panel className="xl:col-span-8" icon={<TrendingUp size={16} />} title="Order intake and shipments"
          note={money ? `USD thousands by month · ${fmt.usd(trendTotal * 1000)} booked in the period` : `Pieces by month · ${fmt.num(trendTotal)} booked in the period`}
          actions={<select className="input h-7 w-auto" value={months} onChange={(e) => setMonths(Number(e.target.value))} aria-label="Period"><option value={6}>Last 6 months</option><option value={12}>Last 12 months</option></select>}>
          <div className="h-[250px]">
            <ResponsiveContainer>
              <AreaChart data={trend} margin={{ top: 6, right: 6, left: -12, bottom: 0 }}>
                <defs>
                  <linearGradient id="gIntake" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={C.teal} stopOpacity={0.22} /><stop offset="100%" stopColor={C.teal} stopOpacity={0} /></linearGradient>
                </defs>
                <CartesianGrid stroke={C.grid} vertical={false} />
                <XAxis dataKey="month" {...AXIS} />
                <YAxis {...AXIS} axisLine={false} width={48} />
                <Tooltip {...TOOLTIP} formatter={(x: number, n: string) => [money ? `$${x}k` : `${fmt.num(x)} pcs`, n === 'intake' ? 'Booked' : 'Shipped']} />
                <Area type="monotone" dataKey="intake" name="intake" stroke={C.teal} strokeWidth={2} fill="url(#gIntake)" />
                <Area type="monotone" dataKey="shipped" name="shipped" stroke={C.navy} strokeWidth={1.75} strokeDasharray="4 3" fill="transparent" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 flex gap-4 text-[11.5px] text-mute">
            <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded bg-accent" />Booked (order date)</span>
            <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 border-t-2 border-dashed border-brand-700" />Shipped (ex-factory)</span>
          </div>
        </Panel>

        <Panel className="xl:col-span-4" icon={<ClipboardList size={16} />} title="Orders by status" note="Click a status to open the order register">
          <ul className="space-y-2.5">
            {statusDist.map((s) => (
              <li key={s.status}>
                <button className="w-full text-left" onClick={() => nav(`/orders?status=${s.status}`)}>
                  <div className="mb-1 flex items-center justify-between text-[12.5px]">
                    <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: STATUS_COLOR[s.status] }} />{fmt.label(s.status)}</span>
                    <span className="num text-mute"><b className="font-semibold text-ink">{s.count}</b>{money && <> · {fmt.usdK(s.value)}</>}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-mute-100"><div className="h-1.5 rounded-full" style={{ width: `${(s.count / maxCount) * 100}%`, background: STATUS_COLOR[s.status] }} /></div>
                </button>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel className="xl:col-span-7" icon={<AlertTriangle size={16} />} title="At-risk orders" bodyClass="p-0"
          actions={can('control_tower.view') && <Link to="/control-tower" className="flex items-center gap-1 text-[12.5px] font-medium">Control tower <ArrowRight size={13} /></Link>}>
          {atRiskOrders.length ? (
            <div className="overflow-x-auto"><table className="tbl">
              <thead><tr><th>Order</th><th>Risk</th><th>Next milestone</th><th className="text-right">Slip</th><th>Projected</th></tr></thead>
              <tbody>{atRiskOrders.map((o) => (
                <tr key={o.id} className="cursor-pointer" onClick={() => nav(can('control_tower.view') ? `/control-tower?order=${o.id}` : `/orders/${o.id}`)}>
                  <td><div className="num font-semibold">{o.order_no}</div><div className="text-[11.5px] text-mute">{o.buyer_name}</div></td>
                  <td><StatusPill status={o.risk_level} /></td>
                  <td className="text-[12.5px]">{o.next_milestone ?? '—'}</td>
                  <td className="num text-right font-medium text-bad">{fmt.days(o.projected_slip_days)}</td>
                  <td className="num text-[12.5px]">{fmt.date(o.projected_ex_factory)}</td>
                </tr>
              ))}</tbody>
            </table></div>
          ) : <Empty>No orders at risk.</Empty>}
        </Panel>

        <Panel className="xl:col-span-5" icon={<CalendarClock size={16} />} title="Upcoming ex-factory" note="Next 30 days" bodyClass="p-0">
          {upcoming.length ? (
            <ul className="divide-y divide-mute-100">{upcoming.map((o) => (
              <li key={o.id}>
                <Link to={`/orders/${o.id}`} className="flex items-center gap-3 px-4 py-2.5 text-ink no-underline hover:bg-canvas-50 hover:no-underline">
                  <div className="w-12 shrink-0 rounded-md border border-mute-200 py-1 text-center leading-tight">
                    <div className="text-[10px] font-semibold uppercase text-mute">{new Date(`${o.ex_factory_date}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' })}</div>
                    <div className="num text-[15px] font-semibold">{Number(o.ex_factory_date.slice(8, 10))}</div>
                  </div>
                  <div className="min-w-0 flex-1"><div className="num truncate text-[13px] font-semibold">{o.order_no} <span className="font-normal text-mute">· {o.buyer_name}</span></div>
                    <div className="truncate text-[11.5px] text-mute">{fmt.num(o.total_qty)} pcs · {o.factory_code ?? 'unallocated'} · {o.next_milestone ?? 'ready'}</div></div>
                  {o.projected_slip_days > 0 ? <Pill tone="bad" dot>+{o.projected_slip_days} d</Pill> : <Pill tone="ok" dot>on plan</Pill>}
                </Link>
              </li>
            ))}</ul>
          ) : <Empty>Nothing leaves the factories in the next 30 days.</Empty>}
        </Panel>

        <Panel className="xl:col-span-8" icon={<Inbox size={16} />} title="Buyer performance" note="Active order book, margin, on-time delivery and credit" bodyClass="p-0"
          actions={can('reports.view') && <Link to="/reports" className="flex items-center gap-1 text-[12.5px] font-medium">Buyer intelligence <ArrowRight size={13} /></Link>}>
          <div className="overflow-x-auto"><table className="tbl">
            <thead><tr><th>Buyer</th><th className="w-[30%]">{money ? 'Order book' : 'Pieces on order'}</th><th className="text-right">Margin</th><th className="text-right">OTD</th><th>Credit</th></tr></thead>
            <tbody>{buyerRows.map((b) => (
              <tr key={b.id} className="cursor-pointer" onClick={() => nav(`/buyers/${b.id}`)}>
                <td><div className="font-medium">{b.name}</div><div className="text-[11.5px] text-mute">{b.country} · {b.act} active{b.risk ? <span className="text-bad"> · {b.risk} at risk</span> : null}</div></td>
                <td><div className="flex items-center gap-2"><div className="flex-1"><Bar value={b.book} max={maxBook} tone="accent" /></div><span className="num w-16 text-right text-[12.5px]">{money ? v(b.book) : fmt.num(b.qty)}</span></div></td>
                <td className={clsx('num text-right', Number(b.weighted_margin_pct) < 12 && 'text-bad')}>{money ? fmt.pct(b.weighted_margin_pct) : '—'}</td>
                <td className="num text-right">{fmt.pct(b.otd_pct, 0)}</td>
                <td><StatusPill status={b.credit_status} label={b.credit_status ? String(b.credit_status).toUpperCase() : undefined} /></td>
              </tr>
            ))}</tbody>
          </table></div>
          {!buyerRows.length && <Empty>No active orders for this market.</Empty>}
          <div className="border-t border-mute-100 px-4 py-2"><SourceStamp source="FIN" /></div>
        </Panel>

        <div className="space-y-4 xl:col-span-4">
          {can('approvals.view') && (
            <Panel icon={<BadgeCheck size={16} />} title={can('approvals.approve') ? 'Waiting for your approval' : 'Your requests awaiting approval'} bodyClass="p-0"
              actions={<Link to="/approvals" className="text-[12.5px] font-medium">All</Link>}>
              {approvalList.length ? <ul className="divide-y divide-mute-100">{approvalList.slice(0, 5).map((a) => (
                <li key={a.id}><Link to="/approvals" className="block px-4 py-2.5 text-ink no-underline hover:bg-canvas-50 hover:no-underline">
                  <div className="flex items-center justify-between gap-2"><span className="num text-[13px] font-semibold">{a.entity_ref}</span><Pill tone="warn">{fmt.label(a.entity_type)}</Pill></div>
                  <div className="truncate text-[12px] text-mute">{a.summary}</div>
                </Link></li>
              ))}</ul> : <Empty>Nothing waiting.</Empty>}
            </Panel>
          )}
          <Panel icon={<AlertTriangle size={16} />} title="Priority actions" bodyClass="p-0">
            {actions.length ? <ul className="max-h-[230px] divide-y divide-mute-100 overflow-y-auto">{actions.slice(0, 12).map((a, i) => (
              <li key={i}><Link to={a.to} className="flex items-start gap-2.5 px-4 py-2 text-[12.5px] text-ink no-underline hover:bg-canvas-50 hover:no-underline">
                <span className={clsx('mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full', a.tone === 'bad' ? 'bg-bad' : a.tone === 'warn' ? 'bg-warn' : 'bg-info')} />{a.text}
              </Link></li>
            ))}</ul> : <Empty>Nothing needs attention.</Empty>}
          </Panel>
          <Panel icon={<Factory size={16} />} title="Factory load" note="Committed ÷ available minutes, next 4 weeks">
            <ul className="space-y-2.5">{factoryRows.map((f) => (
              <li key={f.id} className="text-[12.5px]">
                <div className="mb-1 flex justify-between"><span>{f.name}</span><span className="num font-medium">{fmt.pct(f.load, 0)}</span></div>
                <Bar value={f.load} tone={f.load > 95 ? 'bad' : f.load > 85 ? 'warn' : 'ok'} />
              </li>
            ))}</ul>
            <div className="mt-3"><SourceStamp source="PPC" /></div>
          </Panel>
        </div>
      </div>
    </>
  );
}
