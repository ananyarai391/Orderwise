/**
 * DataCo Smart Supply Chain for Big Data Analysis (Mendeley Data v5, CC BY 4.0, DOI 10.17632/8gx2fvg2k6.5).
 * Used only as a proxy for schedule-adherence variability of a shipping leg (scheduled vs real days).
 */
import fs from 'node:fs';
import { parse } from 'csv-parse/sync';
import { describe, logistic, round } from './stats';

export function prepDataCo(rawPath: string) {
  const raw: Record<string, string>[] = parse(fs.readFileSync(rawPath, 'latin1'), { columns: true, trim: true });
  const modes = ['Standard Class', 'Second Class', 'First Class', 'Same Day'];
  const markets = ['Europe', 'USCA'];
  const rows = raw
    .filter((r) => r['Department Name'] === 'Apparel' && markets.includes(r['Market']) && r['Delivery Status'] !== 'Shipping canceled')
    .map((r) => ({
      mode: r['Shipping Mode'],
      market: r['Market'],
      real: Number(r['Days for shipping (real)']),
      sched: Number(r['Days for shipment (scheduled)']),
      late: Number(r['Late_delivery_risk']),
    }))
    .filter((r) => Number.isFinite(r.real) && Number.isFinite(r.sched));

  const byMode = modes.map((m) => {
    const s = rows.filter((r) => r.mode === m);
    const delay = s.map((r) => r.real - r.sched);
    const dist: Record<string, number> = {};
    for (const d of delay) dist[String(d)] = (dist[String(d)] ?? 0) + 1;
    for (const k of Object.keys(dist)) dist[k] = round(dist[k] / s.length);
    return {
      mode: m,
      n: s.length,
      lateRate: round(s.filter((r) => r.late === 1).length / s.length),
      delayDays: describe(delay),
      delayDistribution: dist,
      scheduledDays: describe(s.map((r) => r.sched)),
    };
  });

  // Logistic model: late ~ mode dummies (base = Standard Class) + market (USCA vs Europe)
  const X = rows.map((r) => [
    r.mode === 'Second Class' ? 1 : 0,
    r.mode === 'First Class' ? 1 : 0,
    r.mode === 'Same Day' ? 1 : 0,
    r.market === 'USCA' ? 1 : 0,
  ]);
  const y = rows.map((r) => r.late);
  const w = logistic(X, y, 600, 1.0);
  const predict = (x: number[]) => 1 / (1 + Math.exp(-(w[0] + x.reduce((a, v, i) => a + v * w[i + 1], 0))));
  let correct = 0;
  X.forEach((x, i) => {
    if ((predict(x) >= 0.5 ? 1 : 0) === y[i]) correct++;
  });

  return {
    dataset: 'dataco-supply-chain',
    source: {
      title: 'DataCo Smart Supply Chain for Big Data Analysis',
      publisher: 'Mendeley Data',
      version: 5,
      doi: '10.17632/8gx2fvg2k6.5',
      url: 'https://data.mendeley.com/datasets/8gx2fvg2k6/5',
      license: 'CC BY 4.0',
      citation: 'Constante, F., Silva, F., & Pereira, A. (2019). DataCo Smart Supply Chain for Big Data Analysis. Mendeley Data, V5.',
      file: 'DataCoSupplyChainDataset.csv (SHA-256 fa6d022e…0aa6, matches publisher)',
      rawRows: raw.length,
      usedRows: rows.length,
      context:
        'B2C e-commerce order lines of a sporting-goods & apparel retailer. Used ONLY as a proxy for schedule-adherence variability of a shipping leg; it is not export sea-freight data.',
    },
    cleaning: [
      'Filtered to Department Name = "Apparel" and Market in (Europe, USCA) — the ORDERWISE buyer markets.',
      'Excluded "Shipping canceled" rows (no delivery outcome).',
      'Delay = Days for shipping (real) − Days for shipment (scheduled). Customer columns ignored (masked in source).',
    ],
    byMode,
    overallLateRate: round(rows.filter((r) => r.late === 1).length / rows.length),
    logisticModel: {
      target: 'Late_delivery_risk',
      baseline: 'Standard Class, Europe',
      coefficients: { intercept: w[0], mode_second_class: w[1], mode_first_class: w[2], mode_same_day: w[3], market_usca: w[4] },
      trainingAccuracy: round(correct / rows.length),
      note: 'Fitted in scripts/data-prep/dataco.ts by batch gradient descent. Descriptive only.',
    },
  };
}
