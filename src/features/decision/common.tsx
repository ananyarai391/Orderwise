import { useSearchParams } from 'react-router-dom';
import { useRows } from '@/app/hooks';
import { fmt } from '@/lib/format';

export const DECISION_STATUSES = ['draft', 'pending_approval', 'confirmed', 'in_production', 'on_hold'];

/** Order selector bound to ?order= so pages are linkable from the order record. */
export function useOrderParam() {
  const [sp, setSp] = useSearchParams();
  const orderId = sp.get('order') ?? '';
  return { orderId, setOrderId: (id: string) => setSp(id ? { order: id } : {}) };
}

export function OrderPicker({ value, onChange, statuses = DECISION_STATUSES }: { value: string; onChange: (id: string) => void; statuses?: string[] }) {
  const { rows } = useRows<any>('v_order_summary', { filters: [['status', 'in', statuses]], order: [['ex_factory_date', 'asc']] });
  return (
    <select className="input w-full max-w-[560px]" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Sales order">
      <option value="">Select a sales order…</option>
      {rows.map((o) => (
        <option key={o.id} value={o.id}>
          {o.order_no} · {o.buyer_name} · {o.categories} · {fmt.num(o.total_qty)} pcs · ex-fty {fmt.date(o.ex_factory_date)} · {o.status.replace('_', ' ')}{o.factory_code ? ` · ${o.factory_code}` : ''}
        </option>
      ))}
    </select>
  );
}
