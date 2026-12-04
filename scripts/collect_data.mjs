#!/usr/bin/env node
// 수집가용 자동 수집기 — 공개 출처에서 지표 이력을 받아 market_history.csv 형식으로 병합
// usage: node collect_data.mjs --from 2026-05-01 --to 2026-12-01 --out data/market_history.csv [--manual work/manual.csv]
//   ECOS 키: 환경변수 ECOS_API_KEY (없으면 공개 'sample' 키 — 요청당 10행 제한이라 자동 분할 요청)
//   --manual: date,column,value,source 형식의 수동 수집값(두바이유 등)을 덮어씀
// 출력: CSV + 같은 경로의 .sources.json (컬럼별 출처·최종일)
import fs from 'node:fs';
import path from 'node:path';

const a = (n, d) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : d; };
const FROM = a('--from'), TO = a('--to'), OUT = a('--out', 'data/market_history.csv'), MANUAL = a('--manual');
const KEY = process.env.ECOS_API_KEY || 'sample';
const UA = { 'User-Agent': 'Mozilla/5.0 (report-collector)' };
const COLS = ['sp500', 'kospi_foreign_net', 'ust10y', 'ust2y', 'kr10y', 'kr3y', 'usdkrw', 'jpykrw', 'dubai', 'gold', 'palladium', 'nickel', 'copper'];
const data = {}; // date -> {col: value}
const sources = {};
const isWeekend = (d) => [0, 6].includes(new Date(d + 'T00:00:00Z').getUTCDay());
const put = (date, col, v) => { if (date < FROM || date > TO || isWeekend(date) || v == null || Number.isNaN(v)) return false; (data[date] ??= {})[col] = v; return true; };
const log = (...m) => console.error(...m);

async function get(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(60000) }); if (r.ok) return await r.text(); log(`HTTP ${r.status} ${url}`); }
    catch (e) { log(`retry ${i + 1}: ${e.message} ${url}`); }
  }
  return null;
}

// --- 한국은행 ECOS ---
async function ecos(stat, item, col, label) {
  const ymd = (s) => s.replaceAll('-', '');
  let d = new Date(FROM + 'T00:00:00Z'); const end = new Date(TO + 'T00:00:00Z');
  const step = KEY === 'sample' ? 13 : 400; // sample 키: 10행 제한 → 13일(영업일 ≤ 10) 단위
  let n = 0;
  while (d <= end) {
    const e = new Date(Math.min(end, d.getTime() + (step - 1) * 86400000));
    const url = `https://ecos.bok.or.kr/api/StatisticSearch/${KEY}/json/kr/1/${KEY === 'sample' ? 10 : 1000}/${stat}/D/${ymd(d.toISOString().slice(0, 10))}/${ymd(e.toISOString().slice(0, 10))}/${item}`;
    const t = await get(url);
    try { for (const r of JSON.parse(t).StatisticSearch?.row ?? []) { if (put(`${r.TIME.slice(0, 4)}-${r.TIME.slice(4, 6)}-${r.TIME.slice(6)}`, col, Number(r.DATA_VALUE))) n++; } } catch { log(`ECOS parse fail ${stat}/${item}`); }
    d = new Date(e.getTime() + 86400000);
  }
  sources[col] = label; log(`${col}: ${n}행 (${label})`);
}

// --- FRED ---
async function fred(id, col, label) {
  const t = await get(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=${FROM}&coed=${TO}`);
  let n = 0;
  for (const line of (t ?? '').split('\n').slice(1)) { const [dd, v] = line.trim().split(','); if (v && v !== '.' && put(dd, col, Number(v))) n++; }
  sources[col] = label; log(`${col}: ${n}행 (${label})`);
}

// --- Westmetall (LBMA 금 고시가, LME Cash-Settlement) ---
const MON = { January: 1, February: 2, March: 3, April: 4, May: 5, June: 6, July: 7, August: 8, September: 9, October: 10, November: 11, December: 12 };
async function westmetall(field, col, label) {
  const t = await get(`https://www.westmetall.com/en/markdaten.php?action=table&field=${field}`);
  const re = /<td[^>]*>\s*(\d{2})\.\s*([A-Za-z]+)\s+(\d{4})\s*<\/td>\s*<td[^>]*>\s*([\d,.\-]+)\s*<\/td>/g;
  let m, n = 0;
  while ((m = re.exec(t ?? ''))) { if (m[4] === '-') continue; if (put(`${m[3]}-${String(MON[m[2]]).padStart(2, '0')}-${m[1]}`, col, Number(m[4].replace(/,/g, '')))) n++; }
  sources[col] = label; log(`${col}: ${n}행 (${label})`);
}

// --- Yahoo Finance (대체 출처) ---
async function yahoo(sym, col, label, onlyMissing = false) {
  const t = await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1y&interval=1d`);
  let n = 0;
  try {
    const r = JSON.parse(t).chart.result[0]; const tz = r.meta.gmtoffset;
    r.timestamp.forEach((ts, i) => {
      const c = r.indicators.quote[0].close[i]; if (c == null) return;
      let dd = new Date((ts + tz) * 1000).toISOString().slice(0, 10);
      // 선물 일봉이 주말(다음 세션 시작 시각)로 찍히는 경우가 있어 직전 금요일로 되돌린다 — 금요일 값이 없을 때만
      const wd = new Date(dd + 'T00:00:00Z').getUTCDay();
      if (wd === 0 || wd === 6) {
        dd = new Date(new Date(dd + 'T00:00:00Z').getTime() - (wd === 0 ? 2 : 1) * 86400000).toISOString().slice(0, 10);
        if (data[dd]?.[col] != null) return;
      }
      if (onlyMissing && data[dd]?.[col] != null) return;
      if (put(dd, col, +c.toFixed(2))) n++;
    });
  } catch { log(`Yahoo parse fail ${sym}`); }
  if (!onlyMissing) sources[col] = label; else if (n) sources[col] += ` (+최근 ${n}일 ${label})`;
  log(`${col}: ${n}행 (${label}${onlyMissing ? ' 보충' : ''})`);
}

await westmetall('USD_ozt_London', 'gold', 'LBMA Gold Price (London Fixing, via Westmetall)');
await westmetall('LME_Ni_cash', 'nickel', 'LME Nickel Cash-Settlement (via Westmetall)');
await westmetall('LME_Cu_cash', 'copper', 'LME Copper Cash-Settlement (via Westmetall)');
await yahoo('PA=F', 'palladium', 'NYMEX 팔라듐 근월물 종가 (LBMA 대체)');
await ecos('731Y001', '0000001', 'usdkrw', '한국은행 ECOS 원/달러 매매기준율(서울외국환중개)');
await ecos('731Y001', '0000002', 'jpykrw', '한국은행 ECOS 원/100엔');
await ecos('802Y001', '0030000', 'kospi_foreign_net', '한국은행 ECOS 외국인 순매수(유가증권시장)');
await ecos('817Y002', '010200000', 'kr3y', '한국은행 ECOS 국고채 3년');
await ecos('817Y002', '010210000', 'kr10y', '한국은행 ECOS 국고채 10년');
await fred('DGS10', 'ust10y', 'FRED DGS10');
await fred('DGS2', 'ust2y', 'FRED DGS2');
await fred('SP500', 'sp500', 'FRED SP500');
await yahoo('^GSPC', 'sp500', 'Yahoo ^GSPC', true);

if (MANUAL && fs.existsSync(MANUAL)) {
  for (const line of fs.readFileSync(MANUAL, 'utf8').split(/\r?\n/).slice(1)) {
    const [dd, col, v, src] = line.split(',').map((s) => s?.trim());
    if (!dd || !COLS.includes(col)) continue;
    put(dd, col, Number(v));
    if (!(sources[col] ?? '').includes(src)) sources[col] = sources[col] ? `${sources[col]} / 수동: ${src}` : `수동: ${src}`;
  }
}

// 행 기준: 원/달러 매매기준율이 있는 한국 영업일 + (런던·뉴욕만 열린 날도 보존)
const dates = Object.keys(data).sort();
const lines = ['date,' + COLS.join(',')];
for (const dd of dates) lines.push([dd, ...COLS.map((c) => data[dd][c] ?? '')].join(','));
fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
fs.writeFileSync(OUT, lines.join('\n') + '\n');
const last = {}; for (const c of COLS) { const d = dates.filter((x) => data[x][c] != null).pop(); last[c] = d ?? null; }
fs.writeFileSync(OUT.replace(/\.csv$/, '.sources.json'), JSON.stringify({ collected_at: new Date().toISOString(), sources, last_date: last }, null, 2));
console.log(JSON.stringify({ rows: dates.length, last_date: last }, null, 2));
