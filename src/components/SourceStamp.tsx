import clsx from 'clsx';
import { RefreshCw } from 'lucide-react';
import { useRows } from '@/app/hooks';

const NAMES: Record<string, string> = { CRM: 'CRM', INV: 'Inventory', PROC: 'Procurement', PPC: 'PPC', PROD: 'Production', QA: 'Quality', WHL: 'Logistics', FIN: 'Finance' };

export function ago(iso: string | null | undefined): string {
  if (!iso) return 'never';
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

/** Freshness: < 24 h current, < 72 h ageing, older stale. */
export function freshness(iso: string | null | undefined): 'fresh' | 'ageing' | 'stale' {
  if (!iso) return 'stale';
  const h = (Date.now() - new Date(iso).getTime()) / 3_600_000;
  return h < 24 ? 'fresh' : h < 72 ? 'ageing' : 'stale';
}

/** "Inventory · synced 2 h ago" — where a figure comes from and how current it is. */
export function SourceStamp({ source, className, at }: { source: string | string[]; className?: string; at?: string | null }) {
  const { rows } = useRows<any>('v_source_freshness');
  const codes = Array.isArray(source) ? source : [source];
  return (
    <span className={clsx('inline-flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-mute', className)}>
      {codes.map((code) => {
        const s = rows.find((r) => r.code === code);
        const ts = at ?? s?.last_sync_at;
        const f = s?.last_status === 'failed' ? 'stale' : freshness(ts);
        return (
          <span key={code} className="inline-flex items-center gap-1.5" title={`${NAMES[code] ?? code}: last updated ${ts ? new Date(ts).toLocaleString() : 'never'}`}>
            <span className={clsx('h-1.5 w-1.5 rounded-full', f === 'fresh' ? 'bg-ok' : f === 'ageing' ? 'bg-warn' : 'bg-bad')} aria-hidden />
            <RefreshCw size={11} className="opacity-60" />
            <span>{NAMES[code] ?? code} · {f === 'stale' && ts ? 'stale, ' : ''}updated {ago(ts)}</span>
          </span>
        );
      })}
    </span>
  );
}
