import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Activity, AlertOctagon, PlayCircle, RefreshCw, Zap } from 'lucide-react';
import { useRows } from '@/app/hooks';
import { useSession } from '@/app/session';
import { DataTable } from '@/components/DataTable';
import { Empty, Kpi, KpiStrip, Modal, PageHeader, Panel, Pill, StatusPill, useToast } from '@/components/ui';
import { ago, freshness } from '@/components/SourceStamp';
import { fmt } from '@/lib/format';
import { EVENT_CONTRACTS, runSimulatedSync, sendMalformedEvent } from '@/integrations/simulators';

/** Administrator-only view of module connections and message exchange health. */
export function IntegrationHealth() {
  const { db, can } = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const manage = can('integrations.manage');
  const [busy, setBusy] = useState<string | null>(null);
  const [payload, setPayload] = useState<any | null>(null);
  const { rows: sources } = useRows<any>('v_integration_status', { order: [['code', 'asc']] });
  const { rows: events, loading } = useRows<any>('integration_events', { order: [['received_at', 'desc']], limit: 400 });
  const { rows: runs } = useRows<any>('sync_runs', { order: [['started_at', 'desc']], limit: 200 });

  const modules = useMemo(() => sources.map((s) => {
    const ev = events.filter((e) => e.source_code === s.code);
    const lastOk = runs.find((r) => r.source_code === s.code && r.status === 'ok');
    const pending = ev.filter((e) => (e.direction === 'inbound' && e.sync_status === 'received') || (e.direction === 'outbound' && e.sync_status === 'sent')).length;
    const failed = Number(s.failed_events);
    const fr = freshness(s.last_sync_at);
    const health = failed > 0 || s.last_status === 'failed' ? 'failed' : fr !== 'fresh' || s.last_status === 'partial' ? 'attention' : 'ok';
    return { ...s, lastOk: lastOk?.finished_at ?? null, pending, failed, health, lastError: ev.find((e) => e.sync_status === 'failed')?.error };
  }), [sources, events, runs]);
  const errors = events.filter((e) => e.sync_status === 'failed');

  const sync = async (code: string) => {
    setBusy(code);
    try {
      const r = await runSimulatedSync(db, code);
      toast(r.failed ? 'bad' : 'ok', `${code}: ${r.events} message(s) exchanged, ${r.failed} failed`);
    } catch (e) { toast('bad', (e as Error).message); }
    await qc.invalidateQueries();
    setBusy(null);
  };

  return (
    <>
      <PageHeader title="Integration health" subtitle="Connections between ORDERWISE and the other ERP modules: synchronisation status, pending and failed messages, and exchange errors."
        actions={manage && <>
          <button className="btn-secondary" disabled={!!busy} onClick={async () => { setBusy('test'); const r = await sendMalformedEvent(db); await qc.invalidateQueries(); setBusy(null); toast('info', `Test message ${r.sync_status}${r.error ? `: ${r.error}` : ''}`); }}><Zap size={14} />Send test error message</button>
          <button className="btn-primary" disabled={!!busy} onClick={async () => { for (const s of sources) await sync(s.code); }}><RefreshCw size={14} className={busy ? 'animate-spin' : ''} />Synchronise all</button>
        </>} />
      <KpiStrip cols={5}>
        <Kpi label="Modules" value={modules.length} sub={`${modules.filter((m) => m.is_simulated).length} simulated endpoints`} />
        <Kpi label="Healthy" value={modules.filter((m) => m.health === 'ok').length} tone="ok" />
        <Kpi label="Need attention" value={modules.filter((m) => m.health !== 'ok').length} tone={modules.some((m) => m.health !== 'ok') ? 'warn' : undefined} />
        <Kpi label="Pending messages" value={modules.reduce((a, m) => a + m.pending, 0)} sub="awaiting processing or acknowledgement" />
        <Kpi label="Failed messages" value={errors.length} tone={errors.length ? 'bad' : 'ok'} />
      </KpiStrip>

      <Panel className="mt-4" icon={<Activity size={16} />} title="Modules" bodyClass="p-0 overflow-x-auto">
        <table className="tbl">
          <thead><tr><th>Module</th><th>Connection</th><th>Last successful sync</th><th>Freshness</th><th className="text-right">In</th><th className="text-right">Out</th><th className="text-right">Pending</th><th className="text-right">Failed</th><th>Health</th>{manage && <th />}</tr></thead>
          <tbody>{modules.map((m) => (
            <tr key={m.code}>
              <td><div className="font-semibold">{m.name.split(' — ')[0]}</div><div className="text-[11.5px] text-mute">{m.provides}</div></td>
              <td>{m.is_simulated ? <Pill tone="warn" dot>Simulated endpoint</Pill> : <Pill tone="ok" dot>Connected</Pill>}<div className="num mt-0.5 text-[11px] text-mute">{m.endpoint}</div></td>
              <td className="num">{fmt.dateTime(m.lastOk ?? m.last_sync_at)}</td>
              <td className="text-[12px]">{ago(m.last_sync_at)}</td>
              <td className="num text-right">{m.inbound_events}</td>
              <td className="num text-right">{m.outbound_events}</td>
              <td className="num text-right">{m.pending}</td>
              <td className={clsx('num text-right', m.failed && 'font-semibold text-bad')}>{m.failed}</td>
              <td><StatusPill status={m.health === 'ok' ? 'ok' : m.health === 'failed' ? 'failed' : 'watch'} label={m.health === 'ok' ? 'healthy' : m.health === 'failed' ? 'errors' : 'attention'} /></td>
              {manage && <td><button className="btn-secondary btn-sm" disabled={!!busy} onClick={() => sync(m.code)}><PlayCircle size={13} />{busy === m.code ? 'Syncing…' : 'Sync'}</button></td>}
            </tr>
          ))}</tbody>
        </table>
      </Panel>

      <div className="mt-4 grid gap-4 xl:grid-cols-[1fr_1.4fr]">
        <Panel icon={<AlertOctagon size={16} />} title="Exchange errors" note="Messages that could not be applied; nothing else was changed" bodyClass="p-0">
          {errors.length ? <ul className="max-h-[420px] divide-y divide-mute-100 overflow-y-auto">{errors.slice(0, 40).map((e) => (
            <li key={e.id}><button className="w-full px-4 py-2.5 text-left hover:bg-canvas-50" onClick={() => setPayload(e)}>
              <div className="flex justify-between gap-2"><span className="num text-[12.5px] font-semibold">{e.source_code} · {e.event_type}</span><span className="num text-[11.5px] text-mute">{fmt.dateTime(e.received_at)}</span></div>
              <div className="text-[12px] text-bad">{e.error}</div>
            </button></li>
          ))}</ul> : <Empty>No exchange errors.</Empty>}
        </Panel>
        <DataTable rows={events} loading={loading} title="Message log" onRowClick={setPayload} csvName="integration-messages" maxHeight="420px" dense pageSize={50}
          searchKeys={['event_type', 'source_reference', 'entity_ref', 'error', 'source_code']}
          filters={[
            { key: 'src', label: 'Module', options: sources.map((s) => ({ value: s.code, label: s.code })), match: (r, v) => r.source_code === v },
            { key: 'dir', label: 'Direction', options: [{ value: 'inbound', label: 'Inbound' }, { value: 'outbound', label: 'Outbound' }], match: (r, v) => r.direction === v },
            { key: 'st', label: 'Status', options: ['applied', 'failed', 'received', 'sent', 'acknowledged'].map((s) => ({ value: s, label: s })), match: (r, v) => r.sync_status === v },
          ]}
          columns={[
            { key: 'received_at', label: 'Time', render: (r) => <span className="num">{fmt.dateTime(r.received_at)}</span> },
            { key: 'source_code', label: 'Module' },
            { key: 'direction', label: 'Dir.', render: (r) => <span className="text-[12px]">{r.direction === 'inbound' ? 'In' : 'Out'}</span> },
            { key: 'event_type', label: 'Message', render: (r) => <span className="num text-[12px]">{r.event_type}</span> },
            { key: 'entity_ref', label: 'Reference', render: (r) => <span className="num text-[11.5px] text-mute">{r.entity_ref ?? r.source_reference}</span> },
            { key: 'sync_status', label: 'Status', render: (r) => <StatusPill status={r.sync_status} /> },
          ]} />
      </div>

      <Modal open={!!payload} wide title={`${payload?.event_type} · ${payload?.source_reference}`} onClose={() => setPayload(null)}>
        {payload && <>
          <dl className="kv mb-3"><dt>Direction</dt><dd>{payload.direction}</dd><dt>Module</dt><dd>{payload.source_code}</dd><dt>Occurred</dt><dd className="num">{fmt.dateTime(payload.occurred_at)}</dd><dt>Received</dt><dd className="num">{fmt.dateTime(payload.received_at)}</dd><dt>Processed</dt><dd className="num">{fmt.dateTime(payload.processed_at)}</dd><dt>Status</dt><dd><StatusPill status={payload.sync_status} /> {payload.error}</dd><dt>Contract</dt><dd className="text-[12px]">{EVENT_CONTRACTS[payload.event_type]?.effect ?? '—'}</dd></dl>
          <pre className="max-h-[50vh] overflow-auto rounded-lg bg-canvas p-3 text-[11.5px]">{JSON.stringify(payload.payload, null, 2)}</pre>
        </>}
      </Modal>
    </>
  );
}
