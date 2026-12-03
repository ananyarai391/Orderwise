/** Chart palette and axis styling shared by every chart (consistent with the design tokens). */
export const C = {
  navy: '#26345F',
  teal: '#0E6E86',
  sky: '#6BA9C8',
  sand: '#D5A04A',
  ember: '#C2572B',
  slate: '#A3AEBE',
  green: '#2E8B57',
  red: '#C0392B',
  grid: '#EBEFF4',
  axis: '#64748B',
};

export const AXIS = { tick: { fontSize: 11, fill: C.axis }, axisLine: { stroke: '#DCE2EA' }, tickLine: false } as const;
export const TOOLTIP = { contentStyle: { fontSize: 12, borderRadius: 8, border: '1px solid #DCE2EA', boxShadow: '0 8px 24px -8px rgba(15,23,42,.2)' }, cursor: { fill: 'rgba(14,110,134,0.06)' } } as const;
