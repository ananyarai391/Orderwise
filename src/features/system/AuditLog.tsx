import { useMemo, useState } from 'react';
import { Lock } from 'lucide-react';
import { useRows } from '@/app/hooks';
import { Field, Notice, PageHeader } from '@/components/ui';
import { AuditTable } from '@/features/orders/Orders';
import { addDays, todayIso } from '@/domain/dates';
import { fmt } from '@/lib/format';

const TABLES = ['sales_orders', 'sales_order_variants', 'order_amendments', 'approvals', 'quotations', 'enquiries', 'costing_sheets', 'buyers', 'buyer_credit_snapshots', 'payment_references',
  'order_allocations', 'feasibility_assessments', 'order_milestones', 'risks', 'escalations', 'escalation_messages', 'profiles', 'user_roles', 'role_permissions', 'research_parameters'];

export function AuditLog() {
  const [table, setTable] = useState('');
  const [from, setFrom] = useState(addDays(todayIso(), -30));
  const [to, setTo] = useState(todayIso());
  const [user, setUser] = useState('');
  const [role, setRole] = useState('');
  const [kind, setKind] = useState('');
  const { rows, loading } = useRows<any>('v_audit', {
    filters: [...(table ? [['table_name', 'eq', table] as any] : []), ['at', 'gte', `${from}T00:00:00Z`], ['at', 'lte', `${to}T23:59:59Z`]],
    order: [['at', 'desc']], limit: 2000,
  });
  const users = useMemo(() => [...new Set(rows.map((r) => r.actor_name).filter(Boolean))].sort(), [rows]);
  const roles = useMemo(() => [...new Set(rows.flatMap((r) => String(r.actor_role ?? '').split(', ')).filter(Boolean))].sort(), [rows]);
  const list = rows.filter((r) => (!user || r.actor_name === user) && (!role || String(r.actor_role ?? '').includes(role))
    && (!kind || (kind === 'decisions' ? r.table_name === 'approvals' && ['approved', 'rejected'].includes(r.new_data?.status) : r.action === kind)));
  return (
    <>
      <PageHeader title="Audit log" subtitle="Every change to business records with the user, role, business action, record and before/after values. Click an entry for field-level detail." />
      <Notice className="mb-3" icon={<Lock size={15} className="mt-[1px] shrink-0" />}>Audit entries are written by the database and cannot be edited or deleted by any user.</Notice>
      <div className="panel mb-3 grid gap-3 p-3 sm:grid-cols-3 xl:grid-cols-6">
        <Field label="From"><input className="input num" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To"><input className="input num" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Field>
        <Field label="Record type"><select className="input" value={table} onChange={(e) => setTable(e.target.value)}><option value="">All</option>{TABLES.map((t) => <option key={t} value={t}>{fmt.label(t)}</option>)}</select></Field>
        <Field label="User"><select className="input" value={user} onChange={(e) => setUser(e.target.value)}><option value="">All users</option>{users.map((u) => <option key={u}>{u}</option>)}</select></Field>
        <Field label="Role"><select className="input" value={role} onChange={(e) => setRole(e.target.value)}><option value="">All roles</option>{roles.map((r) => <option key={r}>{r}</option>)}</select></Field>
        <Field label="Change"><select className="input" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All changes</option><option value="insert">Created</option><option value="update">Updated</option><option value="delete">Deleted</option><option value="decisions">Approvals & rejections</option></select></Field>
      </div>
      <AuditTable rows={list} loading={loading} />
    </>
  );
}
