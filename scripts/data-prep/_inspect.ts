import fs from 'node:fs';
import { parse } from 'csv-parse/sync';
const rows: any[] = parse(fs.readFileSync(process.argv[2], 'latin1'), { columns: true });
console.log('rows', rows.length);
const count = (k: string) => { const m = new Map<string, number>(); for (const r of rows) m.set(r[k], (m.get(r[k]) ?? 0) + 1); return [...m].sort((a, b) => b[1] - a[1]).slice(0, 25); };
for (const k of ['Department Name', 'Shipping Mode', 'Delivery Status', 'Market', 'Order Status']) console.log(k, count(k));
const app = rows.filter(r => /apparel|clothing|fan shop/i.test(r['Department Name']) );
console.log('apparel-ish dept rows', app.length, count.call(null, 'Category Name').filter(([c]) => /cloth|apparel|shirt|wear|jersey/i.test(c)));
