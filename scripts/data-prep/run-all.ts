import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepGarmentProductivity } from './garment-productivity';
import { prepDataCo } from './dataco';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const out = path.join(root, 'data/derived');
fs.mkdirSync(out, { recursive: true });

const gp = prepGarmentProductivity(path.join(root, 'data/raw/uci-garment-productivity/garments_worker_productivity.csv'));
fs.writeFileSync(path.join(out, 'garment_productivity.json'), JSON.stringify(gp, null, 2));
console.log('garment productivity:', JSON.stringify({ rows: gp.source.cleanRows, sewing: gp.sewing.actualProductivity, attain: gp.sewing.attainmentRatio, style: gp.sewing.styleChangeEffect.map((s) => [s.styleChanges, s.n, s.relativeToNoChange]), teams: gp.sewing.teams }));

const dc = prepDataCo(path.join(root, 'data/raw/dataco-supply-chain/DataCoSupplyChainDataset.csv'));
fs.writeFileSync(path.join(out, 'dataco_delivery.json'), JSON.stringify(dc, null, 2));
console.log('dataco:', JSON.stringify({ used: dc.source.usedRows, modes: dc.byMode.map((m) => [m.mode, m.n, m.lateRate, m.delayDays.mean, m.delayDays.p90, m.scheduledDays.p50]), model: dc.logisticModel }));
