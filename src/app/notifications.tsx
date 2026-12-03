import { useMemo, type ReactNode } from 'react';
import { AlertTriangle, BadgeCheck, Clock, MessagesSquare, ShieldAlert } from 'lucide-react';
import { useRows } from './hooks';
import { useSession } from './session';

export interface Notification { title: string; detail: string; to: string; icon: ReactNode }

/** What needs the signed-in user's attention, tailored to their role. */
export function useNotifications(): Notification[] {
  const { can, rank, user, departments } = useSession();
  const approver = can('approvals.approve');
  const { rows: approvals } = useRows<any>('v_approval_inbox', { filters: [['status', 'eq', 'pending']] }, approver || can('approvals.view'));
  const { rows: escs } = useRows<any>('v_escalation_summary', { filters: [['status', 'neq', 'resolved']] }, can('escalations.view'));
  const { rows: risky } = useRows<any>('v_order_summary', { columns: 'id,order_no,buyer_name,risk_level,projected_slip_days', filters: [['risk_level', 'in', ['critical', 'high']]] }, can('control_tower.view'));
  const { rows: holds } = useRows<any>('v_buyer_summary', { columns: 'id,name,credit_status,orders_active', filters: [['credit_status', 'in', ['hold', 'watch']]] }, can('credit.edit'));

  return useMemo(() => {
    const out: Notification[] = [];
    const R: Record<string, number> = { sales_manager: 2, head_of_sales: 3 };
    if (approver) for (const a of approvals.filter((x) => rank >= R[x.required_role] && x.requested_by !== user?.id))
      out.push({ title: `Approval: ${a.entity_ref}`, detail: a.summary, to: '/approvals', icon: <BadgeCheck size={14} /> });
    const mine = approvals.filter((x) => x.requested_by === user?.id);
    if (!approver && mine.length) out.push({ title: `${mine.length} of your requests awaiting approval`, detail: mine.map((m) => m.entity_ref).slice(0, 4).join(', '), to: '/approvals', icon: <Clock size={14} /> });
    for (const e of escs) {
      if (departments.includes(e.to_department) && e.status === 'sent') out.push({ title: `New escalation ${e.esc_no} · ${e.order_no}`, detail: e.reason, to: `/escalations?id=${e.id}`, icon: <MessagesSquare size={14} /> });
      else if (e.is_overdue) out.push({ title: `Overdue escalation ${e.esc_no} → ${e.to_department}`, detail: e.reason, to: `/escalations?id=${e.id}`, icon: <Clock size={14} /> });
    }
    if (!departments.length) for (const o of risky.filter((x) => x.risk_level === 'critical'))
      out.push({ title: `Critical delivery risk: ${o.order_no}`, detail: `${o.buyer_name} · projected ${o.projected_slip_days} d late`, to: `/control-tower?order=${o.id}`, icon: <AlertTriangle size={14} /> });
    for (const b of holds.filter((x) => x.orders_active > 0))
      out.push({ title: `${b.name}: credit ${String(b.credit_status).toUpperCase()}`, detail: `${b.orders_active} open order(s)`, to: `/buyers/${b.id}`, icon: <ShieldAlert size={14} /> });
    return out;
  }, [approvals, escs, risky, holds, approver, rank, user, departments]);
}
