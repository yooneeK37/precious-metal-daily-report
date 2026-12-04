#!/usr/bin/env node
// 테스트용 합성 데이터 생성기 — 실제 시세가 아님 (config is_sample=true 와 함께 사용)
// usage: node make_sample_data.mjs --from 2026-05-01 --to 2026-12-01 --out data/sample_history.csv
import fs from 'node:fs';
import path from 'node:path';

const a = (n, d) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : d; };
const from = new Date(a('--from', '2026-05-01') + 'T00:00:00Z');
const to = new Date(a('--to', '2026-12-01') + 'T00:00:00Z');
const out = a('--out', 'data/sample_history.csv');

let seed = 20261202;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());

const s = { sp500: 6400, kfn: 0, ust10y: 4.2, ust2y: 3.7, kr10y: 2.9, kr3y: 2.6, usdkrw: 1420, jpykrw: 940, dubai: 72, gold: 3900, palladium: 1150, nickel: 15500, copper: 10200 };
const lines = ['date,sp500,kospi_foreign_net,ust10y,ust2y,kr10y,kr3y,usdkrw,jpykrw,dubai,gold,palladium,nickel,copper'];
for (let d = new Date(from); d <= to; d = new Date(d.getTime() + 86400000)) {
  const wd = d.getUTCDay(); if (wd === 0 || wd === 6) continue;
  const t = (d - from) / 86400000;
  s.sp500 *= 1 + 0.0004 + 0.009 * gauss();
  s.kfn = Math.round(800 * gauss() + 200 * Math.sin(t / 20));
  s.ust10y += 0.03 * gauss(); s.ust2y += 0.03 * gauss();
  s.kr10y += 0.02 * gauss(); s.kr3y += 0.02 * gauss();
  s.usdkrw *= 1 + 0.003 * gauss(); s.jpykrw *= 1 + 0.004 * gauss();
  s.dubai *= 1 + 0.018 * gauss();
  s.gold *= 1 + 0.0005 + 0.008 * gauss() + 0.002 * Math.sin(t / 25);
  s.palladium *= 1 - 0.0004 + 0.02 * gauss() + 0.006 * Math.sin(t / 18);
  s.nickel *= 1 + 0.014 * gauss(); s.copper *= 1 + 0.011 * gauss();
  lines.push([d.toISOString().slice(0, 10), s.sp500.toFixed(2), s.kfn, s.ust10y.toFixed(3), s.ust2y.toFixed(3), s.kr10y.toFixed(3), s.kr3y.toFixed(3),
    s.usdkrw.toFixed(1), s.jpykrw.toFixed(2), s.dubai.toFixed(2), s.gold.toFixed(2), s.palladium.toFixed(2), s.nickel.toFixed(0), s.copper.toFixed(0)].join(','));
}
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
fs.writeFileSync(out, lines.join('\n') + '\n');
console.log(`wrote ${lines.length - 1} rows → ${out}`);
