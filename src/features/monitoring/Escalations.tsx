import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import clsx from 'clsx';
import { CalendarClock, Check, CheckCheck, Send, Siren, Undo2 } from 'lucide-react';
import { useAction, useRows } from '@/app/hooks';
import { useSession } from '@/app/session';
import { DataTable } from '@/components/DataTable';
import { Empty, Field, Kpi, KpiStrip, Modal, PageHeader, Panel, StatusPill, Tabs } from '@/components/ui';
import { fmt } from '@/lib/format';
import { addDays, todayIso } from '@/domain/dates';
import { ago } from '@/components/SourceStamp';

const DEPTS: Record<string, string> = { PPC: 'PPC planning', PROD: 'Production', PROC: 'Procurement', QA: 'Quality', WHL: 'Warehouse & Logistics', FIN: 'Finance', INV: 'Inventory' };
const STEPS = ['raised', 'sent', 'acknowledged', 'in_progress', 'resolved'] as const;
const CAT_DEPT: Record<string, string> = { material: 'PROC', capacity: 'PPC', production: 'PROD', quality: 'QA', logistics: 'WHL', credit: 'FIN' };

export function RaiseEscalationModal({ orderId, risk, preset, onClose }: { orderId: string; risk?: any; preset?: { to_department?: string; severity?: string; reason?: string }; onClose: () => void }) {
  const { run, busy } = useAction();
  const dept0 = preset?.to_department && DEPTS[preset.to_department] ? preset.to_department : risk ? CAT_DEPT[risk.category] ?? 'PPC' : 'PPC';
  const [v, setV] = useState({ to_department: dept0, owner_name: DEPTS[dept0], severity: preset?.severity ?? risk?.severity ?? 'medium', reason: preset?.reason ?? (risk ? `${risk.title}. ${risk.description ?? ''}`.trim() : ''), requested_action: '', expected_resolution_date: addDays(todayIso(), 3) });
  const err: Record<string, string> = {};
  if (!v.reason.trim()) err.reason = 'Reason is required';
  if (!v.owner_name.trim()) err.owner = 'Responsible owner is required';
  if (v.expected_resolution_date < todayIso()) err.date = 'Cannot be in the past';
  return (
    <Modal open title="Escalate to department" onClose={onClose}
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || Object.keys(err).length > 0} onClick={async () => {
        if (await run('raise_escalation', { sales_order_id: orderId, risk_id: risk?.id ?? '', ...v, send_now: true }, (x: any) => `${x.esc_no} sent to ${DEPTS[v.to_department]}`)) onClose();
      }}><Send size={14} />Send escalation</button></>}>
      <p className="mb-3 text-[12.5px] text-mute">The receiving department is notified, can acknowledge, reply, commit to a resolution date and update the status. The full history stays on the order.</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Receiving department"><select className="input" value={v.to_department} onChange={(e) => setV({ ...v, to_department: e.target.value, owner_name: DEPTS[e.target.value] })}>{Object.entries(DEPTS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Responsible owner" error={err.owner}><input className="input" value={v.owner_name} onChange={(e) => setV({ ...v, owner_name: e.target.value })} /></Field>
        <Field label="Severity"><select className="input" value={v.severity} onChange={(e) => setV({ ...v, severity: e.target.value })}>{['low', 'medium', 'high', 'critical'].map((s) => <option key={s}>{s}</option>)}</select></Field>
        <Field label="Needed by" error={err.date}><input className="input num" type="date" value={v.expected_resolution_date} onChange={(e) => setV({ ...v, expected_resolution_date: e.target.value })} /></Field>
        <Field label="Reason (commercial delivery risk)" error={err.reason} className="col-span-2"><textarea className="input h-16 py-1.5" value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} /></Field>
        <Field label="Requested action" className="col-span-2"><input className="input" value={v.requested_action} onChange={(e) => setV({ ...v, requested_action: e.target.value })} placeholder="e.g. add overtime, expedite fabric, re-inspect by Friday" /></Field>
      </div>
    </Modal>
  );
}

export function StatusStepper({ e }: { e: any }) {
  return (
    <ol className="flex flex-wrap items-center gap-1 text-[11.5px]" aria-label="Escalation progress">
      {STEPS.map((s, i) => {
        const at = { raised: e.raised_at, sent: e.sent_at, acknowledged: e.acknowledged_at, in_progress: e.in_progress_at, resolved: e.resolved_at }[s];
        const reached = STEPS.indexOf(e.status) >= i;
        return (
          <li key={s} className="flex items-center gap-1">
            <span className={clsx('flex items-center gap-1 rounded-full border px-2 py-0.5', reached ? 'border-accent/30 bg-accent-50 text-accent' : 'border-mute-200 text-mute')}>
              {reached ? <Check size={11} /> : <span className="h-1.5 w-1.5 rounded-full bg-mute-200" />}{s.replace('_', ' ')}{at && <span className="num opacity-75">· {fmt.dateTime(at)}</span>}
            </span>
            {i < STEPS.length - 1 && <span className="h-px w-3 bg-mute-200" />}
          </li>
        );
      })}
    </ol>
  );
}

/** Two-way thread with the right composer for the signed-in user's side (Sales or receiving department). */
export function EscalationThread({ e, compact }: { e: any; compact?: boolean }) {
  const { can, departments } = useSession();
  const { run, busy } = useAction();
  const { rows: msgs } = useRows<any>('escalation_messages', { filters: [['escalation_id', 'eq', e.id]], order: [['created_at', 'asc']] });
  const isDept = departments.includes(e.to_department) && can('escalations.respond');
  const isSales = can('escalations.create');
  const [body, setBody] = useState('');
  const [status, setStatus] = useState('');
  const [date, setDate] = useState('');
  useEffect(() => { setBody(''); setStatus(''); setDate(''); }, [e.id]);
  const next = STEPS.slice(STEPS.indexOf(e.status) + 1).filter((s) => s !== 'sent');
  const send = async (extra: Record<string, unknown> = {}) => {
    if (await run('escalation_update', { id: e.id, body, status, expected_resolution_date: date, ...extra }, isDept ? 'Response sent to Sales' : 'Message sent')) { setBody(''); setStatus(''); setDate(''); }
  };
  return (
    <div>
      <ul className={clsx('space-y-2.5 overflow-y-auto', compact ? 'max-h-[300px]' : 'max-h-[420px]')}>
        {msgs.map((m) => m.direction === 'system' ? (
          <li key={m.id} className="text-center text-[11.5px] text-mute">{m.body} · {fmt.dateTime(m.created_at)}</li>
        ) : (
          <li key={m.id} className={clsx('max-w-[86%] rounded-lg border px-3 py-2', m.direction === 'dept_to_sales' ? 'border-mute-200 bg-surface' : 'ml-auto border-accent/20 bg-accent-50')}>
            <div className="mb-0.5 flex justify-between gap-3 text-[11px] text-mute">
              <span className="font-semibold text-ink-600">{m.author_name} <span className="font-normal">· {m.direction === 'dept_to_sales' ? DEPTS[m.department_code] ?? m.department_code : 'Sales'}</span></span>
              <span className="num">{fmt.dateTime(m.created_at)}</span>
            </div>
            <div className="whitespace-pre-line text-[13px]">{m.body}</div>
            {m.status_change && <div className="mt-1"><StatusPill status={m.status_change} /></div>}
          </li>
        ))}
        {!msgs.length && <li className="text-[12.5px] text-mute">No messages yet.</li>}
      </ul>
      {isDept && e.status !== 'raised' && (
        <div className="mt-3 rounded-lg border border-mute-200 bg-canvas-50 p-3">
          <div className="mb-2 text-[11.5px] font-semibold uppercase tracking-wide text-mute">Respond as {DEPTS[e.to_department]}</div>
          <textarea className="input h-16 py-1.5" placeholder="Reply to Sales…" value={body} onChange={(x) => setBody(x.target.value)} aria-label="Response" />
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <Field label="Update status" className="w-44"><select className="input" value={status} onChange={(x) => setStatus(x.target.value)}><option value="">No change</option>{next.map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}</select></Field>
            <Field label="Expected resolution" className="w-44"><input className="input num" type="date" min={todayIso()} value={date} onChange={(x) => setDate(x.target.value)} /></Field>
            <button className="btn-primary ml-auto" disabled={busy || (!body.trim() && !status && !date) || (status === 'resolved' && !body.trim())} onClick={() => send()}><Send size={14} />Send response</button>
          </div>
          {status === 'resolved' && !body.trim() && <div className="mt-1 text-[11.5px] text-bad">Add a resolution note.</div>}
          {e.status === 'sent' && !status && <button className="btn-ghost btn-sm mt-2" disabled={busy} onClick={() => run('escalation_update', { id: e.id, status: 'acknowledged', body: body || 'Acknowledged — looking into it.' }, 'Acknowledged')}><CheckCheck size={13} />Quick acknowledge</button>}
        </div>
      )}
      {!isDept && isSales && e.status !== 'raised' && (
        <div className="mt-3 flex gap-2">
          <input className="input" placeholder={`Message ${DEPTS[e.to_department]}…`} value={body} onChange={(x) => setBody(x.target.value)} onKeyDown={(x) => x.key === 'Enter' && body.trim() && send()} aria-label="Message" />
          <button className="btn-secondary" disabled={busy || !body.trim()} onClick={() => send()}><Send size={14} />Send</button>
          {e.status === 'resolved' && <button className="btn-ghost" disabled={busy} onClick={() => run('escalation_update', { id: e.id, status: 'in_progress', body: body || 'Reopened by Sales — issue not resolved' }, 'Escalation reopened')}><Undo2 size={14} />Reopen</button>}
        </div>
      )}
      {isSales && e.status === 'raised' && <button className="btn-primary mt-3" disabled={busy} onClick={() => run('send_escalation', { id: e.id }, 'Escalation sent')}><Send size={14} />Send escalation</button>}
    </div>
  );
}

export function Escalations() {
  const [sp, setSp] = useSearchParams();
  const { can, departments } = useSession();
  const isDeptUser = departments.length > 0 && !can('escalations.create');
  const [tab, setTab] = useState<'open' | 'all'>('open');
  const { rows, loading } = useRows<any>('v_escalation_summary', { order: [['raised_at', 'desc']] });
  const selId = sp.get('id');
  const sel = rows.find((r) => r.id === selId) ?? null;
  const list = tab === 'open' ? rows.filter((r) => r.status !== 'resolved') : rows;
  const resolved = rows.filter((r) => r.days_to_resolve !== null);

  return (
    <>
      <PageHeader title={isDeptUser ? 'Department inbox' : 'Escalations'}
        subtitle={isDeptUser ? 'Escalations raised by Sales to your department. Acknowledge, reply, commit to a resolution date and update the status.' : 'Commercial delivery risks raised to other departments, tracked from raised to resolved with the full two-way history.'} />
      <KpiStrip>
        <Kpi label="Open" value={rows.filter((r) => r.status !== 'resolved').length} />
        <Kpi label={isDeptUser ? 'Need acknowledgement' : 'Awaiting acknowledgement'} value={rows.filter((r) => r.status === 'sent').length} tone={rows.some((r) => r.status === 'sent') ? 'warn' : undefined} />
        <Kpi label="In progress" value={rows.filter((r) => r.status === 'in_progress' || r.status === 'acknowledged').length} />
        <Kpi label="Overdue" value={rows.filter((r) => r.is_overdue).length} tone={rows.some((r) => r.is_overdue) ? 'bad' : 'ok'} />
        <Kpi label="Resolved" value={resolved.length} />
        <Kpi label="Avg days to resolve" value={resolved.length ? (resolved.reduce((a, r) => a + Number(r.days_to_resolve), 0) / resolved.length).toFixed(1) : '—'} />
      </KpiStrip>
      <div className="mt-4 grid gap-4 xl:grid-cols-[1.05fr_1fr]">
        <div>
          <Tabs value={tab} onChange={setTab} tabs={[{ key: 'open', label: 'Open', count: rows.filter((r) => r.status !== 'resolved').length }, { key: 'all', label: 'All', count: rows.length }]} />
          <DataTable rows={list} loading={loading} onRowClick={(r) => setSp({ id: r.id })} rowClassName={(r) => (r.id === selId ? 'bg-accent-50' : undefined)} csvName="escalations" exportable={can('orders.export', 'reports.export')}
            searchKeys={['esc_no', 'order_no', 'buyer_name', 'reason', 'owner_name']}
            filters={[
              ...(isDeptUser && departments.length < 2 ? [] : [{ key: 'dept', label: 'Department', options: Object.entries(DEPTS).map(([d, l]) => ({ value: d, label: l })), match: (r: any, v: string) => r.to_department === v }]),
              { key: 'sev', label: 'Severity', options: ['critical', 'high', 'medium', 'low'].map((s) => ({ value: s, label: s })), match: (r: any, v: string) => r.severity === v },
            ]}
            columns={[
              { key: 'esc_no', label: 'Escalation', render: (r) => <><div className="num font-semibold">{r.esc_no}</div><div className="num text-[11px] text-mute">{r.order_no}</div></> },
              { key: 'to_department', label: 'To', render: (r) => <><div>{DEPTS[r.to_department] ?? r.to_department}</div><div className="text-[11px] text-mute">{r.owner_name}</div></> },
              { key: 'severity', label: 'Severity', value: (r) => ({ low: 1, medium: 2, high: 3, critical: 4 } as any)[r.severity], render: (r) => <StatusPill status={r.severity} /> },
              { key: 'reason', label: 'Reason', render: (r) => <span className="line-clamp-2 text-[12.5px]">{r.reason}</span> },
              { key: 'expected_resolution_date', label: 'Expected', render: (r) => <span className={clsx('num', r.is_overdue && 'font-semibold text-bad')}>{fmt.date(r.expected_resolution_date)}</span> },
              { key: 'status', label: 'Status', render: (r) => <StatusPill status={r.status} /> },
            ]} />
        </div>
        {sel ? (
          <Panel icon={<Siren size={16} />} title={<div className="flex flex-wrap items-center gap-2"><span className="num">{sel.esc_no}</span><span className="text-mute">→</span>{DEPTS[sel.to_department] ?? sel.department_name}<StatusPill status={sel.severity} /></div>}
            note={<>Order <Link to={`/orders/${sel.sales_order_id}`}>{sel.order_no}</Link> · {sel.buyer_name} · last activity {ago(sel.last_message_at)}</>}>
            <dl className="kv mb-3">
              <dt>Reason</dt><dd>{sel.reason}</dd>
              <dt>Requested action</dt><dd>{sel.requested_action || '—'}</dd>
              <dt>Owner</dt><dd>{sel.owner_name}</dd>
              <dt>Expected resolution</dt><dd className={clsx('num flex items-center gap-1.5', sel.is_overdue && 'font-semibold text-bad')}><CalendarClock size={13} />{fmt.date(sel.expected_resolution_date)}{sel.is_overdue && ' · overdue'}</dd>
              {sel.risk_no && <><dt>Linked risk</dt><dd>{sel.risk_no} · {sel.risk_title}</dd></>}
              <dt>Raised by</dt><dd>{sel.raised_by_name ?? '—'}</dd>
              {sel.resolution_note && <><dt>Resolution</dt><dd>{sel.resolution_note}</dd></>}
            </dl>
            <div className="mb-4"><StatusStepper e={sel} /></div>
            <EscalationThread e={sel} />
          </Panel>
        ) : <div className="panel"><Empty>Select an escalation to see its history and respond.</Empty></div>}
      </div>
    </>
  );
}
