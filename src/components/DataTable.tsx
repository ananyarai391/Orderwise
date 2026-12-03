import { useMemo, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Download, MoreHorizontal, Search, X } from 'lucide-react';
import { downloadText, toCsv } from '@/lib/format';
import { Empty, ErrorState, Menu, SkeletonRows } from './ui';

export interface Column<T> {
  key: string;
  label: string;
  render?: (row: T) => ReactNode;
  value?: (row: T) => unknown; // for sort, search and CSV
  align?: 'left' | 'right' | 'center';
  width?: string;
  sortable?: boolean;
  className?: string;
}

export interface FilterDef<T> {
  key: string;
  label: string;
  options: { value: string; label: string }[];
  match: (row: T, value: string) => boolean;
}

export interface RowAction<T> { label: string; icon?: ReactNode; onClick: (row: T) => void; danger?: boolean; hidden?: (row: T) => boolean }
export interface BulkAction<T> { label: string; icon?: ReactNode; onClick: (rows: T[]) => void; danger?: boolean }

export function DataTable<T extends Record<string, any>>({
  rows, columns, filters = [], searchKeys, onRowClick, pageSize: initialPageSize = 25, csvName, exportable = true, empty = 'No records match the current filters.',
  toolbar, dense, initialSort, rowClassName, loading, error, rowActions, bulkActions, maxHeight, title,
}: {
  rows: T[];
  columns: Column<T>[];
  filters?: FilterDef<T>[];
  searchKeys?: string[];
  onRowClick?: (row: T) => void;
  pageSize?: number;
  csvName?: string;
  exportable?: boolean;
  empty?: ReactNode;
  toolbar?: ReactNode;
  dense?: boolean;
  initialSort?: { key: string; dir: 'asc' | 'desc' };
  rowClassName?: (row: T) => string | undefined;
  loading?: boolean;
  error?: Error | null;
  rowActions?: RowAction<T>[];
  bulkActions?: BulkAction<T>[];
  /** Constrain the body height so the sticky header stays visible in long tables. */
  maxHeight?: string;
  title?: ReactNode;
}) {
  const [q, setQ] = useState('');
  const [fv, setFv] = useState<Record<string, string>>({});
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(initialSort ?? null);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(initialPageSize);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const val = (row: T, c: Column<T>) => (c.value ? c.value(row) : row[c.key]);
  const keyOf = (r: T, i: number) => String(r.id ?? i);
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let out = rows.filter((r) => filters.every((f) => !fv[f.key] || f.match(r, fv[f.key])));
    if (needle) {
      const keys = searchKeys ?? columns.map((c) => c.key);
      out = out.filter((r) => keys.some((k) => String(r[k] ?? '').toLowerCase().includes(needle)));
    }
    if (sort) {
      const col = columns.find((c) => c.key === sort.key);
      if (col) {
        out = [...out].sort((a, b) => {
          const x = val(a, col), y = val(b, col);
          if (x === y) return 0;
          if (x === null || x === undefined) return 1;
          if (y === null || y === undefined) return -1;
          const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
          return sort.dir === 'asc' ? r : -r;
        });
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, q, fv, sort, columns]);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const p = Math.min(page, pages - 1);
  const view = filtered.slice(p * pageSize, (p + 1) * pageSize);
  const selectedRows = filtered.filter((r, i) => selected.has(keyOf(r, i)));
  const allOnPage = view.length > 0 && view.every((r, i) => selected.has(keyOf(r, p * pageSize + i)));
  const active = q || Object.values(fv).some(Boolean);

  const exportCsv = (list: T[]) => {
    const csvRows = list.map((r) => Object.fromEntries(columns.map((c) => [c.key, val(r, c)])));
    downloadText(`${csvName ?? 'orderwise-export'}.csv`, toCsv(csvRows, columns.map((c) => ({ key: c.key, label: c.label }))));
  };
  const bulk: BulkAction<T>[] = [...(bulkActions ?? []), ...(csvName && exportable ? [{ label: 'Export selected', icon: <Download size={14} />, onClick: (r: T[]) => exportCsv(r) }] : [])];
  const selectable = !!bulkActions?.length;

  return (
    <div className="panel overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-mute-100 px-3 py-2.5">
        {title && <div className="mr-2 text-[14px] font-semibold">{title}</div>}
        <div className="relative w-full max-w-[260px]">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-mute-300" />
          <input className="input h-8 pl-8" placeholder="Search…" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} aria-label="Search table" />
        </div>
        {filters.map((f) => (
          <select key={f.key} className={clsx('input h-8 w-auto min-w-[130px]', fv[f.key] && 'border-accent bg-accent-50 text-accent')} value={fv[f.key] ?? ''} aria-label={f.label}
            onChange={(e) => { setFv({ ...fv, [f.key]: e.target.value }); setPage(0); }}>
            <option value="">{f.label}: all</option>
            {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        ))}
        {active && <button className="btn-ghost btn-sm" onClick={() => { setQ(''); setFv({}); }}><X size={13} />Clear</button>}
        <div className="ml-auto flex items-center gap-2">
          {toolbar}
          <span className="num text-[12px] text-mute">{filtered.length.toLocaleString()} {filtered.length === 1 ? 'record' : 'records'}</span>
          {csvName && exportable && <button className="btn-secondary btn-sm" onClick={() => exportCsv(filtered)}><Download size={13} />Export</button>}
        </div>
      </div>
      {selectable && selectedRows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-accent/20 bg-accent-50 px-3 py-2 text-[12.5px]">
          <span className="font-medium text-accent">{selectedRows.length} selected</span>
          {bulk.map((b) => <button key={b.label} className={b.danger ? 'btn-danger btn-sm' : 'btn-secondary btn-sm'} onClick={() => b.onClick(selectedRows)}>{b.icon}{b.label}</button>)}
          <button className="btn-ghost btn-sm" onClick={() => setSelected(new Set())}>Clear selection</button>
        </div>
      )}
      {error ? <div className="p-4"><ErrorState error={error} /></div> : loading ? <SkeletonRows cols={Math.min(columns.length, 6)} /> : (
        <div className="overflow-auto" style={maxHeight ? { maxHeight } : undefined}>
          <table className="tbl">
            <thead>
              <tr>
                {selectable && (
                  <th className="w-8"><input type="checkbox" aria-label="Select all on page" checked={allOnPage} onChange={() => {
                    const s = new Set(selected);
                    view.forEach((r, i) => (allOnPage ? s.delete(keyOf(r, p * pageSize + i)) : s.add(keyOf(r, p * pageSize + i))));
                    setSelected(s);
                  }} /></th>
                )}
                {columns.map((c) => (
                  <th key={c.key} style={{ width: c.width }} className={clsx(c.align === 'right' && 'text-right', c.align === 'center' && 'text-center')}
                    aria-sort={sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                    {c.sortable === false ? c.label : (
                      <button className={clsx('group inline-flex items-center gap-1 uppercase hover:text-ink', sort?.key === c.key && 'text-ink')}
                        onClick={() => setSort(sort?.key === c.key ? { key: c.key, dir: sort.dir === 'asc' ? 'desc' : 'asc' } : { key: c.key, dir: 'asc' })}>
                        {c.label}
                        {sort?.key === c.key ? (sort.dir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />) : <ArrowUpDown size={11} className="opacity-0 transition-opacity group-hover:opacity-60" />}
                      </button>
                    )}
                  </th>
                ))}
                {rowActions?.length ? <th className="w-10" aria-label="Actions" /> : null}
              </tr>
            </thead>
            <tbody>
              {view.map((r, i) => {
                const k = keyOf(r, p * pageSize + i);
                const acts = rowActions?.filter((a) => !a.hidden?.(r)) ?? [];
                return (
                  <tr key={k} onClick={onRowClick ? () => onRowClick(r) : undefined} className={clsx(onRowClick && 'cursor-pointer', selected.has(k) && 'bg-accent-50/50', rowClassName?.(r))}>
                    {selectable && (
                      <td onClick={(e) => e.stopPropagation()} className="w-8">
                        <input type="checkbox" aria-label="Select row" checked={selected.has(k)} onChange={() => { const s = new Set(selected); if (s.has(k)) s.delete(k); else s.add(k); setSelected(s); }} />
                      </td>
                    )}
                    {columns.map((c) => (
                      <td key={c.key} className={clsx(dense && 'py-1.5', c.align === 'right' && 'text-right', c.align === 'center' && 'text-center', c.className)}>
                        {c.render ? c.render(r) : (r[c.key] ?? '—')}
                      </td>
                    ))}
                    {rowActions?.length ? (
                      <td className="w-10 text-right" onClick={(e) => e.stopPropagation()}>
                        {acts.length > 0 && (
                          <Menu width="w-48" trigger={() => <button className="btn-icon h-7 w-7" aria-label="Row actions"><MoreHorizontal size={15} /></button>}
                            items={acts.map((a) => ({ label: a.label, icon: a.icon, danger: a.danger, onClick: () => a.onClick(r) }))} />
                        )}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!view.length && <Empty>{empty}</Empty>}
        </div>
      )}
      {!loading && !error && filtered.length > 10 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-mute-100 px-3 py-2 text-[12px] text-mute">
          <label className="flex items-center gap-1.5">Rows per page
            <select className="input h-7 w-auto py-0" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(0); }}>
              {[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <div className="flex items-center gap-1">
            <span className="num mr-2">{p * pageSize + 1}–{Math.min((p + 1) * pageSize, filtered.length)} of {filtered.length}</span>
            <button className="btn-icon h-7 w-7" disabled={p === 0} onClick={() => setPage(p - 1)} aria-label="Previous page"><ChevronLeft size={15} /></button>
            <button className="btn-icon h-7 w-7" disabled={p >= pages - 1} onClick={() => setPage(p + 1)} aria-label="Next page"><ChevronRight size={15} /></button>
          </div>
        </div>
      )}
    </div>
  );
}
