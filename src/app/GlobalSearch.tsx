import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import { Building2, ClipboardList, CornerDownLeft, FileText, Inbox, Search } from 'lucide-react';
import { useRows } from './hooks';
import { useSession } from './session';
import { NAV } from './nav';

interface Hit { group: string; label: string; hint: string; to: string; icon: typeof Search }

/** Command-palette style search across orders, buyers, quotations, enquiries and pages the user may open. */
export function GlobalSearch({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { can } = useSession();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const { rows: orders } = useRows<any>('v_order_summary', { columns: 'id,order_no,buyer_name,buyer_po_no,status,categories' }, open && can('orders.view'));
  const { rows: buyers } = useRows<any>('buyers', { columns: 'id,code,name,country' }, open && can('buyers.view'));
  const { rows: quotes } = useRows<any>('v_quotation_summary', { columns: 'id,quote_no,revision_no,buyer_name,style_name,status' }, open && can('quotations.view'));
  const { rows: enqs } = useRows<any>('v_enquiry_summary', { columns: 'id,enquiry_no,buyer_name,style_name,status' }, open && can('enquiries.view'));
  useEffect(() => { if (open) { setQ(''); setHi(0); } }, [open]);

  const hits = useMemo<Hit[]>(() => {
    const n = q.trim().toLowerCase();
    const m = (...s: unknown[]) => !n || s.some((x) => String(x ?? '').toLowerCase().includes(n));
    const pages = NAV.flatMap((g) => g.items).filter((i) => can(i.perm) && m(i.label)).map((i) => ({ group: 'Pages', label: i.label, hint: '', to: i.to, icon: i.icon }));
    if (!n) return pages.slice(0, 8);
    return [
      ...orders.filter((o) => m(o.order_no, o.buyer_name, o.buyer_po_no, o.categories)).slice(0, 6).map((o) => ({ group: 'Sales orders', label: o.order_no, hint: `${o.buyer_name} · PO ${o.buyer_po_no} · ${String(o.status).replace(/_/g, ' ')}`, to: `/orders/${o.id}`, icon: ClipboardList })),
      ...buyers.filter((b) => m(b.code, b.name, b.country)).slice(0, 4).map((b) => ({ group: 'Buyers', label: b.name, hint: `${b.code} · ${b.country}`, to: `/buyers/${b.id}`, icon: Building2 })),
      ...quotes.filter((x) => m(x.quote_no, x.buyer_name, x.style_name)).slice(0, 4).map((x) => ({ group: 'Quotations', label: `${x.quote_no} r${x.revision_no}`, hint: `${x.buyer_name} · ${x.style_name}`, to: `/quotations/${x.id}`, icon: FileText })),
      ...enqs.filter((x) => m(x.enquiry_no, x.buyer_name, x.style_name)).slice(0, 4).map((x) => ({ group: 'Enquiries', label: x.enquiry_no, hint: `${x.buyer_name} · ${x.style_name}`, to: `/enquiries/${x.id}`, icon: Inbox })),
      ...pages.slice(0, 3),
    ];
  }, [q, orders, buyers, quotes, enqs, can]);

  if (!open) return null;
  const go = (h: Hit) => { onClose(); nav(h.to); };
  let lastGroup = '';
  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center bg-brand-950/40 p-4 pt-[12vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal aria-label="Search" className="w-full max-w-xl animate-fade-in overflow-hidden rounded-xl border border-mute-200 bg-surface shadow-pop">
        <div className="flex items-center gap-2.5 border-b border-mute-100 px-4">
          <Search size={16} className="text-mute" />
          <input autoFocus className="h-12 flex-1 bg-transparent text-[14px] outline-none placeholder:text-mute-300" placeholder="Search orders, buyers, quotations, enquiries or pages…" value={q}
            onChange={(e) => { setQ(e.target.value); setHi(0); }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setHi(Math.min(hi + 1, hits.length - 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setHi(Math.max(hi - 1, 0)); }
              if (e.key === 'Enter' && hits[hi]) go(hits[hi]);
              if (e.key === 'Escape') onClose();
            }} />
          <kbd className="rounded border border-mute-200 px-1.5 text-[10.5px] text-mute">Esc</kbd>
        </div>
        <ul className="max-h-[52vh] overflow-y-auto py-1.5">
          {hits.map((h, i) => {
            const head = h.group !== lastGroup ? (lastGroup = h.group) : null;
            return (
              <li key={`${h.group}-${h.to}-${i}`}>
                {head && <div className="px-4 pb-1 pt-2 text-[10.5px] font-semibold uppercase tracking-wide text-mute">{head}</div>}
                <button onMouseEnter={() => setHi(i)} onClick={() => go(h)} className={clsx('flex w-full items-center gap-3 px-4 py-2 text-left', i === hi && 'bg-accent-50')}>
                  <h.icon size={15} className={i === hi ? 'text-accent' : 'text-mute'} />
                  <span className="min-w-0 flex-1"><span className="num block truncate text-[13px] font-medium">{h.label}</span>{h.hint && <span className="block truncate text-[11.5px] text-mute">{h.hint}</span>}</span>
                  {i === hi && <CornerDownLeft size={13} className="text-mute" />}
                </button>
              </li>
            );
          })}
          {!hits.length && <li className="px-4 py-6 text-center text-[13px] text-mute">No results for “{q}”.</li>}
        </ul>
      </div>
    </div>
  );
}
