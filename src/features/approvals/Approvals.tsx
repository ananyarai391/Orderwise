import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAction, useRows } from '@/app/hooks';
import { useSession } from '@/app/session';
import { DataTable } from '@/components/DataTable';
import { Field, Modal, PageHeader, StatusPill, Tabs } from '@/components/ui';
import { fmt } from '@/lib/format';

const RANK: Record<string, number> = { sales_manager: 2, head_of_sales: 3 };

export function entityLink(a: { entity_type: string; entity_id: string; link_id: string }) {
  if (a.entity_type === 'quotation') return `/quotations/${a.entity_id}`;
  if (a.entity_type === 'allocation') return `/allocation?order=${a.link_id}`;
  return `/orders/${a.link_id}`;
}

export function ApprovalDecision({ approval, onClose }: { approval: any | null; onClose: () => void }) {
  const { run, busy } = useAction();
  const [comment, setComment] = useState('');
  const [err, setErr] = useState('');
  if (!approval) return null;
  const decide = async (decision: 'approved' | 'rejected') => {
    if (decision === 'rejected' && !comment.trim()) { setErr('A comment is required when rejecting'); return; }
    const r = await run('decide_approval', { approval_id: approval.id, decision, comment }, `Decision recorded: ${decision}`);
    if (r) { setComment(''); setErr(''); onClose(); }
  };
  return (
    <Modal open title={`Decide: ${approval.entity_ref ?? ''}`} onClose={onClose}
      footer={<>
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn-danger" disabled={busy} onClick={() => decide('rejected')}>Reject</button>
        <button className="btn-primary" disabled={busy} onClick={() => decide('approved')}>Approve</button>
      </>}>
      <dl className="kv mb-4">
        <dt>Rule</dt><dd>{approval.rule_code} — {approval.rule_description}</dd>
        <dt>Summary</dt><dd>{approval.summary}</dd>
        <dt>Buyer</dt><dd>{approval.buyer_name ?? '—'}</dd>
        <dt>Requested by</dt><dd>{approval.requested_by_name ?? 'System'} · {fmt.dateTime(approval.requested_at)}</dd>
      </dl>
      <p className="mb-3 text-[12.5px]"><Link to={entityLink(approval)} onClick={onClose}>Open the {approval.entity_type.replace('_', ' ')} to review details →</Link></p>
      <Field label="Comment" error={err} hint="Required when rejecting; stored in the audit trail">
        <textarea className="input h-20 py-1.5" value={comment} onChange={(e) => setComment(e.target.value)} />
      </Field>
    </Modal>
  );
}

export function Approvals() {
  const { rank, user, can } = useSession();
  const decider = can('approvals.approve', 'approvals.reject');
  const [tab, setTab] = useState<'mine' | 'pending' | 'history'>('mine');
  const { rows } = useRows<any>('v_approval_inbox', { order: [['requested_at', 'desc']] });
  const [sel, setSel] = useState<any | null>(null);
  const pending = rows.filter((r) => r.status === 'pending');
  const mine = decider ? pending.filter((r) => rank >= RANK[r.required_role]) : [];
  const list = tab === 'mine' ? mine : tab === 'pending' ? pending : rows.filter((r) => r.status !== 'pending');

  return (
    <>
      <PageHeader title="Approvals" subtitle="Table-driven approval rules (margin floors, order acceptance, high value, credit, amendments, cancellations, allocation overrides). Approvers cannot approve their own requests." />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'mine', label: 'Waiting for me', count: mine.length }, { key: 'pending', label: 'All pending', count: pending.length }, { key: 'history', label: 'Decided', count: rows.length - pending.length }]} />
      <DataTable rows={list} csvName="approvals" searchKeys={['entity_ref', 'buyer_name', 'summary', 'rule_code']}
        filters={[{ key: 'type', label: 'Type', options: ['quotation', 'sales_order', 'amendment', 'allocation'].map((v) => ({ value: v, label: fmt.label(v) })), match: (r, v) => r.entity_type === v }]}
        columns={[
          { key: 'entity_ref', label: 'Reference', render: (r) => <Link to={entityLink(r)} className="font-medium">{r.entity_ref}</Link> },
          { key: 'entity_type', label: 'Type', render: (r) => fmt.label(r.entity_type) },
          { key: 'buyer_name', label: 'Buyer' },
          { key: 'summary', label: 'Summary', render: (r) => <span className="line-clamp-2">{r.summary}</span> },
          { key: 'required_role', label: 'Needs', render: (r) => fmt.label(r.required_role) },
          { key: 'requested_at', label: 'Requested', render: (r) => <span className="num">{fmt.dateTime(r.requested_at)}</span> },
          { key: 'status', label: 'Status', render: (r) => <StatusPill status={r.status} /> },
          {
            key: 'act', label: '', sortable: false, render: (r) => r.status !== 'pending' ? <span className="text-[12px] text-mute">{r.decided_by_name} {r.comment ? `· “${r.comment}”` : ''}</span>
              : !decider || rank < RANK[r.required_role] ? <span className="text-[12px] text-mute">Needs {fmt.label(r.required_role)}</span>
              : r.requested_by === user?.id ? <span className="text-[12px] text-mute">Your request</span>
              : <button className="btn-primary btn-sm" onClick={() => setSel(r)}>Decide</button>,
          },
        ]} />
      <ApprovalDecision approval={sel} onClose={() => setSel(null)} />
    </>
  );
}
