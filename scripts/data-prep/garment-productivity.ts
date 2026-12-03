/**
 * UCI #597 "Productivity Prediction of Garment Employees" (CC BY 4.0, DOI 10.24432/C51S6D).
 * The raw file is only read; output is a compact derived summary with provenance.
 */
import fs from 'node:fs';
import { parse } from 'csv-parse/sync';
import { describe, ecdf, round } from './stats';

export function prepGarmentProductivity(rawPath: string) {
  const raw: Record<string, string>[] = parse(fs.readFileSync(rawPath, 'utf8'), { columns: true, trim: true });
  const issues: string[] = [];
  let deptFixed = 0;
  let capped = 0;
  const rows = raw
    .map((r) => {
      let dept = r.department.trim().toLowerCase();
      if (dept === 'sweing') {
        dept = 'sewing';
        deptFixed++;
      }
      let actual = Number(r.actual_productivity);
      if (actual > 1.0) {
        actual = 1.0;
        capped++;
      }
      return {
        dept,
        team: Number(r.team),
        targeted: Number(r.targeted_productivity),
        actual,
        smv: Number(r.smv),
        styleChanges: Number(r.no_of_style_change),
        workers: Number(r.no_of_workers),
      };
    })
    .filter((r) => Number.isFinite(r.actual) && Number.isFinite(r.targeted) && r.targeted > 0);
  issues.push(`Department label "sweing" corrected to "sewing" on ${deptFixed} rows; trailing spaces trimmed ("finishing ").`);
  issues.push(`actual_productivity > 1.0 capped at 1.0 on ${capped} rows (values marginally above 1 are recording artefacts).`);
  issues.push('"wip" has missing values (finishing rows). WIP is not used, so no imputation was performed.');
  const dropped = raw.length - rows.length;
  if (dropped) issues.push(`${dropped} rows dropped for non-numeric or zero target productivity.`);

  const sewing = rows.filter((r) => r.dept === 'sewing');
  const attainment = sewing.map((r) => r.actual / r.targeted);
  const byStyleChange = [0, 1, 2].map((n) => {
    const s = sewing.filter((r) => r.styleChanges === n).map((r) => r.actual);
    return { styleChanges: n, ...describe(s) };
  });
  const base = byStyleChange[0].mean;
  const teams = [...new Set(sewing.map((r) => r.team))]
    .sort((a, b) => a - b)
    .map((t) => {
      const s = sewing.filter((r) => r.team === t);
      return {
        team: t,
        days: s.length,
        meanActual: round(s.reduce((a, b) => a + b.actual, 0) / s.length),
        belowTargetShare: round(s.filter((r) => r.actual < r.targeted).length / s.length),
      };
    });

  return {
    dataset: 'uci-garment-productivity',
    source: {
      title: 'Productivity Prediction of Garment Employees',
      publisher: 'UCI Machine Learning Repository',
      doi: '10.24432/C51S6D',
      url: 'https://archive.ics.uci.edu/dataset/597/productivity+prediction+of+garment+employees',
      license: 'CC BY 4.0',
      citation:
        'Imran, A. A., Rahim, M. S., & Ahmed, T. (2021). Mining the productivity data of the garment industry. International Journal of Business Intelligence and Data Mining. Dataset: UCI ML Repository (2020).',
      file: 'garments_worker_productivity.csv',
      rawRows: raw.length,
      cleanRows: rows.length,
      context: 'Daily team-level records (Jan–Mar 2015) from one Bangladeshi garment manufacturer. Not ORDERWISE factory data.',
    },
    cleaning: issues,
    sewing: {
      actualProductivity: describe(sewing.map((r) => r.actual)),
      targetedProductivity: describe(sewing.map((r) => r.targeted)),
      attainmentRatio: describe(attainment),
      attainmentEcdf: ecdf(attainment, [0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.95, 1.0, 1.05, 1.1, 1.2, 1.3]),
      shareBelowTarget: round(sewing.filter((r) => r.actual < r.targeted).length / sewing.length),
      smv: describe(sewing.map((r) => r.smv)),
      styleChangeEffect: byStyleChange.map((b) => ({ ...b, relativeToNoChange: round(b.mean / base) })),
      teams,
    },
    finishing: { actualProductivity: describe(rows.filter((r) => r.dept === 'finishing').map((r) => r.actual)) },
  };
}
