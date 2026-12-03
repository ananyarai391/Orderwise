/**
 * ORDERWISE design system — shared components ("Modern Enterprise Workspace").
 * Every screen composes these; avoid styling modules independently.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { AlertTriangle, CheckCircle2, ChevronDown, Info, Inbox, Loader2, X, XCircle } from 'lucide-react';

// ------------------------------------------------------------------ status
const TONES = {
  neutral: 'bg-canvas-200 text-ink-600 border-mute-200',
  ok: 'bg-ok-100 text-ok border-ok/20',
  warn: 'bg-warn-100 text-warn border-warn/25',
  bad: 'bg-bad-100 text-bad border-bad/20',
  info: 'bg-info-100 text-info border-info/20',
  accent: 'bg-accent-50 text-accent border-accent/25',
} as const;
const DOTS = { neutral: 'bg-mute-300', ok: 'bg-ok', warn: 'bg-warn', bad: 'bg-bad', info: 'bg-info', accent: 'bg-accent' } as const;
export type Tone = keyof typeof TONES;

const STATUS_TONE: Record<string, Tone> = {
  pass: 'ok', warn: 'warn', fail: 'bad', ok: 'ok', watch: 'warn', hold: 'bad', active: 'ok', on_hold: 'warn', inactive: 'neutral',
  draft: 'neutral', pending_approval: 'warn', confirmed: 'info', in_production: 'accent', shipped: 'ok', closed: 'neutral', cancelled: 'bad',
  new: 'info', costing: 'warn', quoted: 'accent', won: 'ok', lost: 'bad', dropped: 'neutral', approved: 'ok', sent: 'info', accepted: 'ok', rejected: 'bad', superseded: 'neutral', pending: 'warn', withdrawn: 'neutral',
  done: 'ok', in_progress: 'info', delayed: 'bad', none: 'ok', low: 'neutral', medium: 'warn', high: 'bad', critical: 'bad', open: 'warn', mitigating: 'info',
  raised: 'neutral', acknowledged: 'info', resolved: 'ok', applied: 'ok', failed: 'bad', received: 'info', stale: 'warn', partial: 'warn', never: 'neutral', sent_to_ppc: 'ok', proposed: 'info',
  paid: 'ok', overdue: 'bad',
};
const STATUS_LABEL: Record<string, string> = { none: 'on track', sent_to_ppc: 'sent to PPC', in_progress: 'in progress', pending_approval: 'pending approval', on_hold: 'on hold', in_production: 'in production' };

export function Pill({ children, tone = 'neutral', className, dot }: { children: ReactNode; tone?: Tone; className?: string; dot?: boolean }) {
  return (
    <span className={clsx('inline-flex items-center gap-1.5 rounded-full border px-2 py-[1px] text-[11px] font-medium leading-[18px] whitespace-nowrap', TONES[tone], className)}>
      {dot && <span className={clsx('h-1.5 w-1.5 rounded-full', DOTS[tone])} aria-hidden />}
      {children}
    </span>
  );
}

/** Status badge: colour + dot + readable label (never colour alone). */
export function StatusPill({ status, label }: { status: string | null | undefined; label?: string }) {
  if (!status) return <span className="text-mute">—</span>;
  const tone = STATUS_TONE[status] ?? 'neutral';
  return <Pill tone={tone} dot className={status === 'critical' ? 'font-semibold' : undefined}>{label ?? STATUS_LABEL[status] ?? status.replace(/_/g, ' ')}</Pill>;
}

// ------------------------------------------------------------------ layout primitives
export function PageHeader({ title, subtitle, actions, children }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="flex flex-wrap items-center gap-2">{title}</h1>
        {subtitle && <div className="mt-1 max-w-4xl text-[13px] text-mute">{subtitle}</div>}
        {children}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Panel({ title, actions, children, className, bodyClass, note, icon }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string; note?: ReactNode; icon?: ReactNode }) {
  return (
    <section className={clsx('panel min-w-0', className)}>
      {(title || actions) && (
        <div className="panel-h">
          <div className="flex min-w-0 items-start gap-2.5">
            {icon && <span className="mt-0.5 text-mute">{icon}</span>}
            <div className="min-w-0">
              {typeof title === 'string' ? <h2 className="truncate">{title}</h2> : title}
              {note && <div className="mt-0.5 text-[12px] text-mute">{note}</div>}
            </div>
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={clsx('p-4', bodyClass)}>{children}</div>
    </section>
  );
}

export function Kpi({ label, value, sub, tone, onClick, trend }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'bad' | 'warn' | 'ok'; onClick?: () => void; trend?: ReactNode }) {
  const Comp = onClick ? 'button' : 'div';
  return (
    <Comp onClick={onClick} className={clsx('group min-w-0 px-5 py-3.5 text-left', onClick && 'transition-colors hover:bg-canvas-50')}>
      <div className="flex items-center justify-between gap-2">
        <div className="truncate text-[11.5px] font-medium text-mute">{label}</div>
        {trend}
      </div>
      <div className={clsx('num mt-1 text-[22px] font-semibold leading-7 tracking-[-0.01em]', tone === 'bad' ? 'text-bad' : tone === 'warn' ? 'text-warn' : tone === 'ok' ? 'text-ok' : 'text-ink')}>{value}</div>
      {sub && <div className="mt-0.5 truncate text-[11.5px] text-mute">{sub}</div>}
    </Comp>
  );
}

export function KpiStrip({ children, cols = 6 }: { children: ReactNode; cols?: 4 | 5 | 6 }) {
  return <div className={clsx('panel grid grid-cols-2 divide-mute-100 overflow-hidden sm:grid-cols-3 [&>*]:border-b [&>*]:border-r [&>*]:border-mute-100', cols === 6 ? 'xl:grid-cols-6' : cols === 5 ? 'xl:grid-cols-5' : 'xl:grid-cols-4')}>{children}</div>;
}

export function Empty({ children, icon, action }: { children: ReactNode; icon?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
      <span className="grid h-9 w-9 place-items-center rounded-full bg-canvas-200 text-mute">{icon ?? <Inbox size={18} />}</span>
      <div className="max-w-md text-[13px] text-mute">{children}</div>
      {action}
    </div>
  );
}

export function ErrorState({ error }: { error: Error | string }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-bad/25 bg-bad-100/60 px-4 py-3 text-[13px] text-bad">
      <XCircle size={16} className="mt-0.5 shrink-0" />
      <div><div className="font-medium">Couldn’t load this data</div><div className="text-[12.5px] opacity-90">{typeof error === 'string' ? error : error.message}</div></div>
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 text-mute">
      <Loader2 size={15} className="animate-spin text-accent" />
      {label && <span className="text-[12.5px]">{label}</span>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx('skeleton h-3', className)} />;
}

export function SkeletonRows({ rows = 6, cols = 5 }: { rows?: number; cols?: number }) {
  return (
    <div className="space-y-3 p-4" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="grid gap-4" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {Array.from({ length: cols }, (__, j) => <Skeleton key={j} className={j === 0 ? 'w-3/4' : 'w-1/2'} />)}
        </div>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange, className }: { tabs: { key: T; label: ReactNode; count?: number; icon?: ReactNode }[]; value: T; onChange: (k: T) => void; className?: string }) {
  return (
    <div className={clsx('tabbar mb-4 flex gap-0.5 overflow-x-auto overflow-y-hidden border-b border-mute-200', className)} role="tablist">
      {tabs.map((t) => (
        <button key={t.key} role="tab" aria-selected={value === t.key} onClick={() => onChange(t.key)}
          className={clsx('flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 pb-2.5 pt-2 text-[13px] font-medium transition-colors',
            value === t.key ? 'border-accent text-ink' : 'border-transparent text-mute hover:text-ink')}>
          {t.icon && <span className={value === t.key ? 'text-accent' : ''}>{t.icon}</span>}
          {t.label}
          {t.count !== undefined && <span className={clsx('num rounded-full px-1.5 text-[11px]', value === t.key ? 'bg-accent-50 text-accent' : 'bg-canvas-200 text-mute')}>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Pill-style segmented filter (e.g. status quick filters). */
export function Segmented<T extends string>({ options, value, onChange }: { options: { value: T; label: ReactNode; count?: number }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button key={o.value} className={clsx('chip', value === o.value && 'chip-on')} onClick={() => onChange(o.value)} aria-pressed={value === o.value}>
          {o.label}{o.count !== undefined && <span className="num text-[11px] opacity-70">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, error, hint, children, className }: { label: ReactNode; error?: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={clsx('block', className)}>
      <span className="label">{label}</span>
      {children}
      {error ? <span className="mt-1 flex items-center gap-1 text-[11.5px] text-bad"><AlertTriangle size={12} />{error}</span> : hint ? <span className="mt-1 block text-[11.5px] text-mute">{hint}</span> : null}
    </label>
  );
}

function useEscape(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
}

export function Modal({ open, title, onClose, children, footer, wide }: { open: boolean; title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEscape(open, onClose);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-brand-950/40 p-4 pt-[7vh] backdrop-blur-[1px]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal className={clsx('w-full animate-fade-in rounded-xl border border-mute-200 bg-surface shadow-pop', wide ? 'max-w-4xl' : 'max-w-lg')}>
        <div className="flex items-center justify-between gap-3 border-b border-mute-100 px-5 py-3.5">
          <h2 className="text-[15px]">{title}</h2>
          <button className="btn-icon h-7 w-7" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <div className="max-h-[70vh] overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 rounded-b-xl border-t border-mute-100 bg-canvas-50 px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function Drawer({ open, title, subtitle, onClose, children, actions, width = 'max-w-[720px]' }: { open: boolean; title: ReactNode; subtitle?: ReactNode; onClose: () => void; children: ReactNode; actions?: ReactNode; width?: string }) {
  useEscape(open, onClose);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-brand-950/30" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside role="dialog" aria-modal className={clsx('flex h-full w-full animate-slide-in flex-col border-l border-mute-200 bg-canvas shadow-pop', width)}>
        <div className="flex items-start justify-between gap-3 border-b border-mute-200 bg-surface px-5 py-3.5">
          <div className="min-w-0"><h2 className="text-[16px]">{title}</h2>{subtitle && <div className="mt-0.5 text-[12.5px] text-mute">{subtitle}</div>}</div>
          <div className="flex shrink-0 items-center gap-2">{actions}<button className="btn-icon h-7 w-7" onClick={onClose} aria-label="Close"><X size={16} /></button></div>
        </div>
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
      </aside>
    </div>
  );
}

export function ConfirmDialog({ open, title, message, confirmLabel = 'Confirm', danger, onConfirm, onClose, busy }: { open: boolean; title: string; message: ReactNode; confirmLabel?: string; danger?: boolean; onConfirm: () => void; onClose: () => void; busy?: boolean }) {
  return (
    <Modal open={open} title={title} onClose={onClose}
      footer={<><button className="btn-secondary" onClick={onClose}>Cancel</button><button className={danger ? 'btn-danger' : 'btn-primary'} disabled={busy} onClick={onConfirm}>{confirmLabel}</button></>}>
      <div className="text-[13px] text-ink-600">{message}</div>
    </Modal>
  );
}

export function Notice({ tone = 'info', children, className, icon }: { tone?: 'info' | 'warn' | 'bad' | 'ok'; children: ReactNode; className?: string; icon?: ReactNode }) {
  const c = { info: 'border-info/25 bg-info-100/60 text-[#1E3A8A]', warn: 'border-warn/25 bg-warn-100/70 text-[#7C3E06]', bad: 'border-bad/25 bg-bad-100/70 text-bad', ok: 'border-ok/25 bg-ok-100/70 text-[#14532D]' }[tone];
  const I = { info: Info, warn: AlertTriangle, bad: XCircle, ok: CheckCircle2 }[tone];
  return <div className={clsx('flex items-start gap-2 rounded-lg border px-3 py-2 text-[12.5px]', c, className)}>{icon ?? <I size={15} className="mt-[1px] shrink-0" />}<div className="min-w-0 flex-1">{children}</div></div>;
}

export function Bar({ value, max = 100, tone }: { value: number; max?: number; tone?: 'ok' | 'warn' | 'bad' | 'accent' }) {
  const pct = Math.max(0, Math.min(100, (value / (max || 1)) * 100));
  const c = tone === 'bad' ? 'bg-bad' : tone === 'warn' ? 'bg-warn' : tone === 'ok' ? 'bg-ok' : 'bg-accent';
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-mute-100" role="meter" aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={max}>
      <div className={clsx('h-1.5 rounded-full transition-[width] duration-300', c)} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Lightweight tooltip (hover/focus). */
export function Tooltip({ content, children, side = 'right' }: { content: ReactNode; children: ReactNode; side?: 'right' | 'bottom' | 'top' }) {
  return (
    <span className="group/tt relative inline-flex">
      {children}
      <span role="tooltip" className={clsx('pointer-events-none absolute z-[70] whitespace-nowrap rounded-md bg-brand-950 px-2 py-1 text-[11.5px] font-medium text-white opacity-0 shadow-pop transition-opacity duration-100 group-hover/tt:opacity-100 group-focus-within/tt:opacity-100',
        side === 'right' && 'left-full top-1/2 ml-2 -translate-y-1/2', side === 'bottom' && 'left-1/2 top-full mt-1.5 -translate-x-1/2', side === 'top' && 'bottom-full left-1/2 mb-1.5 -translate-x-1/2')}>{content}</span>
    </span>
  );
}

/** Dropdown menu anchored to a trigger. */
export function Menu({ trigger, items, align = 'right', width = 'w-56' }: { trigger: (open: boolean) => ReactNode; items: ({ label: ReactNode; onClick?: () => void; icon?: ReactNode; danger?: boolean; disabled?: boolean; hint?: ReactNode } | 'divider' | { header: ReactNode })[]; align?: 'left' | 'right'; width?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', h);
    window.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); window.removeEventListener('keydown', k); };
  }, [open]);
  return (
    <div ref={ref} className="relative inline-flex">
      <span onClick={() => setOpen(!open)}>{trigger(open)}</span>
      {open && (
        <div role="menu" className={clsx('absolute top-full z-[60] mt-1.5 animate-fade-in overflow-hidden rounded-lg border border-mute-200 bg-surface py-1 shadow-pop', width, align === 'right' ? 'right-0' : 'left-0')}>
          {items.map((it, i) => it === 'divider' ? <div key={i} className="my-1 border-t border-mute-100" />
            : 'header' in it ? <div key={i} className="px-3 pb-1 pt-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-mute">{it.header}</div>
            : (
              <button key={i} role="menuitem" disabled={it.disabled} onClick={() => { setOpen(false); it.onClick?.(); }}
                className={clsx('flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-[13px] transition-colors disabled:opacity-40', it.danger ? 'text-bad hover:bg-bad-100' : 'text-ink-700 hover:bg-canvas')}>
                {it.icon && <span className="text-mute">{it.icon}</span>}
                <span className="min-w-0 flex-1">{it.label}{it.hint && <span className="block text-[11.5px] text-mute">{it.hint}</span>}</span>
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

/** Searchable select (combobox) for long option lists. */
export function Combobox({ value, onChange, options, placeholder = 'Select…', className, disabled, ariaLabel }: {
  value: string; onChange: (v: string) => void; options: { value: string; label: string; hint?: string }[]; placeholder?: string; className?: string; disabled?: boolean; ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const sel = options.find((o) => o.value === value);
  const list = options.filter((o) => !q || `${o.label} ${o.hint ?? ''}`.toLowerCase().includes(q.toLowerCase())).slice(0, 200);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);
  const pick = (v: string) => { onChange(v); setOpen(false); setQ(''); };
  return (
    <div ref={ref} className={clsx('relative', className)}>
      <button type="button" disabled={disabled} aria-label={ariaLabel} aria-haspopup="listbox" aria-expanded={open} onClick={() => { setOpen(!open); setHi(0); }}
        className="input flex items-center justify-between gap-2 text-left">
        <span className={clsx('truncate', !sel && 'text-mute-300')}>{sel?.label ?? placeholder}</span>
        <ChevronDown size={14} className="shrink-0 text-mute" />
      </button>
      {open && (
        <div className="absolute left-0 right-0 top-full z-[60] mt-1 animate-fade-in overflow-hidden rounded-lg border border-mute-200 bg-surface shadow-pop">
          <input autoFocus className="w-full border-b border-mute-100 px-3 py-2 text-[13px] outline-none" placeholder="Type to search…" value={q}
            onChange={(e) => { setQ(e.target.value); setHi(0); }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setHi(Math.min(hi + 1, list.length - 1)); }
              if (e.key === 'ArrowUp') { e.preventDefault(); setHi(Math.max(hi - 1, 0)); }
              if (e.key === 'Enter' && list[hi]) { e.preventDefault(); pick(list[hi].value); }
              if (e.key === 'Escape') setOpen(false);
            }} />
          <ul role="listbox" className="max-h-72 overflow-y-auto py-1">
            {list.map((o, i) => (
              <li key={o.value} role="option" aria-selected={o.value === value}>
                <button type="button" onMouseEnter={() => setHi(i)} onClick={() => pick(o.value)}
                  className={clsx('block w-full px-3 py-1.5 text-left text-[13px]', i === hi ? 'bg-accent-50' : '', o.value === value && 'font-medium text-accent')}>
                  <span className="block truncate">{o.label}</span>{o.hint && <span className="block truncate text-[11.5px] text-mute">{o.hint}</span>}
                </button>
              </li>
            ))}
            {!list.length && <li className="px-3 py-2 text-[12.5px] text-mute">No matches</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ toasts
type Toast = { id: number; tone: 'ok' | 'bad' | 'info'; text: string };
const ToastCtx = createContext<(tone: Toast['tone'], text: string) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((tone: Toast['tone'], text: string) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, tone, text }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), tone === 'bad' ? 7000 : 3500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[80] flex w-[min(420px,calc(100vw-32px))] flex-col gap-2" aria-live="polite">
        {items.map((t) => {
          const I = t.tone === 'ok' ? CheckCircle2 : t.tone === 'bad' ? XCircle : Info;
          return (
            <div key={t.id} className="pointer-events-auto flex animate-fade-in items-start gap-2.5 rounded-lg border border-mute-200 bg-surface px-3.5 py-2.5 text-[13px] text-ink shadow-pop">
              <I size={16} className={clsx('mt-[1px] shrink-0', t.tone === 'ok' ? 'text-ok' : t.tone === 'bad' ? 'text-bad' : 'text-info')} />
              <span className="flex-1">{t.text}</span>
              <button className="text-mute hover:text-ink" onClick={() => setItems((x) => x.filter((y) => y.id !== t.id))} aria-label="Dismiss"><X size={14} /></button>
            </div>
          );
        })}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);
