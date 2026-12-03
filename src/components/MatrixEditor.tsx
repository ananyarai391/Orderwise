import { useState } from 'react';
import { splitByRatios } from '@/domain/consumption';
import { fmt } from '@/lib/format';

export interface Cell { colour_id: string; size_code: string; quantity: number }

/** Colour × size quantity matrix stored as structured variant rows (never as text). */
export function MatrixEditor({ cells, onChange, colours, sizes, readOnly }: {
  cells: Cell[];
  onChange?: (c: Cell[]) => void;
  colours: { id: string; name: string; hex: string }[];
  sizes: { code: string; sort_order: number }[];
  readOnly?: boolean;
}) {
  const rowIds = [...new Set(cells.map((c) => c.colour_id))];
  const sizeCodes = sizes.filter((s) => cells.some((c) => c.size_code === s.code) || !readOnly).map((s) => s.code);
  const q = (c: string, s: string) => cells.find((x) => x.colour_id === c && x.size_code === s)?.quantity ?? 0;
  const set = (c: string, s: string, v: number) => {
    const rest = cells.filter((x) => !(x.colour_id === c && x.size_code === s));
    onChange?.([...rest, { colour_id: c, size_code: s, quantity: Math.max(0, Math.round(v || 0)) }]);
  };
  const total = cells.reduce((a, c) => a + c.quantity, 0);
  const [fill, setFill] = useState<{ total: number; sizes: Record<string, number> } | null>(null);
  const [addCol, setAddCol] = useState('');

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="tbl">
          <thead><tr><th>Colour</th>{sizeCodes.map((s) => <th key={s} className="text-right">{s}</th>)}<th className="text-right">Total</th><th className="text-right">Share</th>{!readOnly && <th />}</tr></thead>
          <tbody>
            {rowIds.map((cid) => {
              const col = colours.find((x) => x.id === cid);
              const rt = sizeCodes.reduce((a, s) => a + q(cid, s), 0);
              return (
                <tr key={cid}>
                  <td className="whitespace-nowrap"><span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm align-middle" style={{ background: col?.hex }} />{col?.name ?? cid}</td>
                  {sizeCodes.map((s) => (
                    <td key={s} className="text-right">
                      {readOnly ? <span className="num">{fmt.num(q(cid, s))}</span>
                        : <input className="input num h-7 w-[76px] px-1.5 text-right" type="number" min={0} value={q(cid, s) || ''} placeholder="0" onChange={(e) => set(cid, s, Number(e.target.value))} aria-label={`${col?.name} ${s}`} />}
                    </td>
                  ))}
                  <td className="num text-right font-medium">{fmt.num(rt)}</td>
                  <td className="num text-right text-mute">{total ? fmt.pct((rt / total) * 100) : '—'}</td>
                  {!readOnly && <td><button className="btn-ghost btn-sm" onClick={() => onChange?.(cells.filter((x) => x.colour_id !== cid))} aria-label="Remove colour">✕</button></td>}
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="bg-canvas">
              <td className="font-medium">Total</td>
              {sizeCodes.map((s) => <td key={s} className="num text-right">{fmt.num(rowIds.reduce((a, c) => a + q(c, s), 0))}</td>)}
              <td className="num text-right font-semibold">{fmt.num(total)}</td><td />{!readOnly && <td />}
            </tr>
            <tr>
              <td className="text-[11px] text-mute">Size share</td>
              {sizeCodes.map((s) => <td key={s} className="num text-right text-[11px] text-mute">{total ? fmt.pct((rowIds.reduce((a, c) => a + q(c, s), 0) / total) * 100, 0) : '—'}</td>)}
              <td colSpan={readOnly ? 2 : 3} />
            </tr>
          </tfoot>
        </table>
      </div>
      {!readOnly && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <select className="input h-7 w-auto" value={addCol} onChange={(e) => setAddCol(e.target.value)} aria-label="Colour to add">
            <option value="">Add colour…</option>
            {colours.filter((c) => !rowIds.includes(c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <button className="btn-secondary btn-sm" disabled={!addCol} onClick={() => { onChange?.([...cells, ...sizeCodes.slice(0, 1).map((s) => ({ colour_id: addCol, size_code: s, quantity: 0 }))]); setAddCol(''); }}>Add</button>
          <button className="btn-ghost btn-sm" disabled={!rowIds.length} onClick={() => setFill({ total: total || 10000, sizes: Object.fromEntries(sizeCodes.map((s) => [s, ['S', 'XL'].includes(s) ? 20 : ['M', 'L'].includes(s) ? 30 : 0])) })}>Fill by ratio…</button>
        </div>
      )}
      {fill && (
        <div className="mt-2 rounded border border-mute-200 bg-canvas p-3">
          <div className="flex flex-wrap items-end gap-2">
            <label><span className="label">Total pcs</span><input className="input num h-7 w-28" type="number" value={fill.total} onChange={(e) => setFill({ ...fill, total: Number(e.target.value) })} /></label>
            {sizeCodes.map((s) => <label key={s}><span className="label">{s} %</span><input className="input num h-7 w-16" type="number" value={fill.sizes[s] ?? 0} onChange={(e) => setFill({ ...fill, sizes: { ...fill.sizes, [s]: Number(e.target.value) } })} /></label>)}
            <span className="pb-1.5 text-[11.5px] text-mute">Colours split equally; sizes must total 100%.</span>
            <button className="btn-primary btn-sm" disabled={Math.abs(Object.values(fill.sizes).reduce((a, b) => a + b, 0) - 100) > 0.01 || !(fill.total > 0)} onClick={() => {
              const v = splitByRatios(fill.total, rowIds.map((id) => ({ id, ratioPct: 100 / rowIds.length })), Object.entries(fill.sizes).filter(([, p]) => p > 0).map(([code, p]) => ({ code, ratioPct: p })));
              onChange?.(v.map((x) => ({ colour_id: x.colourId, size_code: x.sizeCode, quantity: x.quantity })));
              setFill(null);
            }}>Apply</button>
            <button className="btn-ghost btn-sm" onClick={() => setFill(null)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
