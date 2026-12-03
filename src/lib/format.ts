const usd0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const usd2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const n0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

const isNil = (v: unknown) => v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v));

export const fmt = {
  usd: (v: unknown, dp: 0 | 2 = 0) => (isNil(v) ? '—' : `$${(dp ? usd2 : usd0).format(Number(v))}`),
  usdK: (v: unknown) => {
    if (isNil(v)) return '—';
    const n = Number(v);
    if (Math.abs(n) >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
    if (Math.abs(n) >= 1_000) return `$${(n / 1_000).toFixed(1)}k`;
    return `$${usd0.format(n)}`;
  },
  inr: (v: unknown) => (isNil(v) ? '—' : `₹${inr.format(Number(v))}`),
  num: (v: unknown, dp = 0) => (isNil(v) ? '—' : dp ? Number(v).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp }) : n0.format(Number(v))),
  pct: (v: unknown, dp = 1) => (isNil(v) ? '—' : `${Number(v).toFixed(dp)}%`),
  prob: (v: unknown) => (isNil(v) ? '—' : `${Math.round(Number(v) * 100)}%`),
  date: (v: unknown) => {
    if (!v) return '—';
    const d = new Date(`${String(v).slice(0, 10)}T00:00:00Z`);
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit', timeZone: 'UTC' });
  },
  dateTime: (v: unknown) => {
    if (!v) return '—';
    const d = new Date(String(v));
    return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  },
  days: (v: unknown) => (isNil(v) ? '—' : `${Number(v) > 0 ? '+' : ''}${Number(v)} d`),
  label: (v: unknown) => (v ? String(v).replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : '—'),
};

export function toCsv(rows: Record<string, unknown>[], columns: { key: string; label: string }[]): string {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns.map((c) => esc(c.label)).join(','), ...rows.map((r) => columns.map((c) => esc(r[c.key])).join(','))].join('\n');
}

export function downloadText(filename: string, text: string, mime = 'text/csv') {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 500);
}
