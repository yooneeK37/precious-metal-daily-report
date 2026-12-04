#!/usr/bin/env node
// 귀금속 원가·시세 일일보고서 생성기 (Node.js 표준 기능만 사용, 단일 HTML 출력)
// usage:
//   node build_report.mjs --data data/market_history.csv --config config.json --date 2026-12-02 \
//        --out reports/2026-12-02.html [--notes work/notes.txt] [--warnings-reviewed]
// 계산식은 references/calc_methods.md 와 1:1 대응한다.
import fs from 'node:fs';
import path from 'node:path';
import { loadRows, validate, parseDate, iso, addDays } from './validate_data.mjs';
import { verifyNotes } from './verify_report.mjs';

const OZ_G = 31.1034768;
const argv = process.argv;
const arg = (n, d) => { const i = argv.indexOf(n); return i > -1 ? argv[i + 1] : d; };
const flag = (n) => argv.includes(n);

// ---------- 유틸 ----------
const ymKey = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
const shiftYm = (key, n) => { const [y, m] = key.split('-').map(Number); const i = y * 12 + (m - 1) + n; return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`; };
const ymLabel = (key) => `${Number(key.split('-')[1])}월`;
const mean = (a) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);
const fmt = (v, dec = 0) => (v == null || Number.isNaN(v) ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }));
const sgn = (v, dec = 0, suf = '') => { if (v == null) return '—'; const r = Number(v.toFixed(dec)); return `${r > 0 ? '+' : ''}${fmt(r === 0 ? 0 : r, dec)}${suf}`; };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const md = (d) => `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
const cls = (v) => (v == null ? '' : v > 0 ? 'up' : v < 0 ? 'down' : '');

function ols(ys) {
  const n = ys.length, mx = (n - 1) / 2, my = mean(ys);
  let sxx = 0, sxy = 0;
  ys.forEach((y, x) => { sxx += (x - mx) ** 2; sxy += (x - mx) * (y - my); });
  const b = sxy / sxx, a = my - b * mx;
  let sst = 0, sse = 0;
  ys.forEach((y, x) => { sst += (y - my) ** 2; sse += (y - (a + b * x)) ** 2; });
  return { b, a, r2: sst > 0 ? 1 - sse / sst : 0 };
}

// ---------- 입력 ----------
const dataPath = arg('--data', 'data/market_history.csv');
const cfg = JSON.parse(fs.readFileSync(arg('--config', 'config.json'), 'utf8'));
const reportDate = parseDate(arg('--date', iso(new Date())));
const outPath = arg('--out', `reports/${iso(reportDate)}.html`);
const notesPath = arg('--notes');
const notes = notesPath && fs.existsSync(notesPath)
  ? fs.readFileSync(notesPath, 'utf8').split(/\r?\n/).map((s) => s.replace(/^[-*•]\s*/, '').trim()).filter(Boolean) : [];

const { head, rows: allRows } = loadRows(dataPath);
const val = validate(allRows, head, reportDate, cfg);
const rows = allRows.filter((r) => r.date < reportDate);
if (!rows.length) { console.error('보고일 이전 데이터가 없습니다.'); process.exit(2); }
const prev = rows[rows.length - 1];
const curKey = ymKey(reportDate), m1Key = shiftYm(curKey, -1), m2Key = shiftYm(curKey, -2);

// ---------- 1. 전일 주요경제지표 ----------
for (const r of rows) {
  r.us_spread = r.ust10y != null && r.ust2y != null ? (r.ust10y - r.ust2y) * 100 : null;
  r.kr_spread = r.kr10y != null && r.kr3y != null ? (r.kr10y - r.kr3y) * 100 : null;
}
const IND = [
  ['주식', 'sp500', 'S&P500', 'pt', 2, 'pct'],
  ['주식', 'kospi_foreign_net', 'KOSPI 외국인 순매수', '억원', 0, 'flow'],
  ['금리', 'ust10y', '美 국채 10Y', '%', 3, 'bp'],
  ['금리', 'ust2y', '美 국채 2Y', '%', 3, 'bp'],
  ['금리', 'us_spread', '美 장단기 스프레드 (10Y−2Y)', 'bp', 1, 'diff'],
  ['금리', 'kr10y', '韓 국고채 10Y', '%', 3, 'bp'],
  ['금리', 'kr3y', '韓 국고채 3Y', '%', 3, 'bp'],
  ['금리', 'kr_spread', '韓 장단기 스프레드 (10Y−3Y)', 'bp', 1, 'diff'],
  ['환율', 'usdkrw', '원/달러 (매매기준율)', '원', 1, 'pct'],
  ['환율', 'jpykrw', '원/100엔', '원', 2, 'pct'],
  ['원자재', 'dubai', '두바이유', 'USD/bbl', 2, 'pct'],
  ['원자재', 'gold', '금', 'USD/oz', 2, 'pct'],
  ['원자재', 'palladium', '팔라듐', 'USD/oz', 2, 'pct'],
  ['원자재', 'nickel', '니켈 (LME 종가)', 'USD/t', 0, 'pct'],
  ['원자재', 'copper', '구리 (LME 종가)', 'USD/t', 0, 'pct'],
];
const SRC = Object.assign({
  sp500: 'S&P DJI / FRED', kospi_foreign_net: 'KRX', ust10y: 'U.S. Treasury', ust2y: 'U.S. Treasury',
  us_spread: '계산', kr10y: '금융투자협회', kr3y: '금융투자협회', kr_spread: '계산',
  usdkrw: '서울외국환중개', jpykrw: '서울외국환중개', dubai: '페트로넷', gold: cfg.metals?.gold?.source ?? 'LBMA',
  palladium: cfg.metals?.palladium?.source ?? 'LBMA', nickel: 'LME', copper: 'LME',
}, (() => { // collect_data.mjs가 남긴 출처 기록이 있으면 우선 사용
  const p = dataPath.replace(/\.csv$/, '.sources.json');
  try { return JSON.parse(fs.readFileSync(p, 'utf8')).sources ?? {}; } catch { return {}; }
})(), cfg.sources ?? {});

const prevWith = (k) => { for (let i = rows.length - 2; i >= 0; i--) if (rows[i][k] != null) return rows[i]; return null; };
let missingIndicators = 0;
const indRows = IND.map(([grp, k, name, unit, dec, kind]) => {
  const v = prev[k];
  if (v == null) { missingIndicators++; return `<tr><td class="grp">${grp}</td><td>${name}</td><td class="num muted">결측</td><td class="unit">${unit}</td><td class="num">—</td><td class="src">${esc(SRC[k])}</td></tr>`; }
  const p = prevWith(k);
  let chg = '—';
  if (kind === 'pct' && p) { const d = v - p[k]; chg = `<span class="${cls(d)}">${sgn(d, dec)} (${sgn((v / p[k] - 1) * 100, 2, '%')})</span>`; }
  if (kind === 'bp' && p) { const d = (v - p[k]) * 100; chg = `<span class="${cls(d)}">${sgn(d, 1, 'bp')}</span>`; }
  if (kind === 'diff' && p) { const d = v - p[k]; chg = `<span class="${cls(d)}">${sgn(d, 1, 'bp')}</span>`; }
  if (kind === 'flow') { const last5 = rows.slice(-5).map((r) => r[k]).filter((x) => x != null); const s = last5.reduce((a, b) => a + b, 0); chg = `5일 누적 <span class="${cls(s)}">${sgn(s, 0)}</span>`; }
  const vCls = kind === 'flow' || kind === 'diff' ? cls(v) : '';
  return `<tr><td class="grp">${grp}</td><td>${name}</td><td class="num ${vCls}">${kind === 'flow' ? sgn(v, dec) : fmt(v, dec)}</td><td class="unit">${unit}</td><td class="num">${chg}</td><td class="src">${esc(SRC[k])}</td></tr>`;
}).join('\n');

// ---------- 2. 귀금속 분석 ----------
// 한국 휴일(매매기준율 미고시)에는 직전 고시 매매기준율이 유효하므로 귀금속 환산용으로만 이월 적용
{ let fx = null; for (const r of rows) { if (r.usdkrw != null) fx = r.usdkrw; r.fx_eff = fx; } }
const krwKg = (r, m) => (r[m] == null || r.fx_eff == null ? null : (r[m] * r.fx_eff / OZ_G) * 1000);

function analyzeMetal(metal) {
  const mc = cfg.metals[metal];
  const prod = cfg.products[mc.linked_product];
  const pts = rows.map((r) => ({ date: r.date, krw: krwKg(r, metal), usd: r[metal], fx: r.fx_eff })).filter((p) => p.krw != null);
  // 월평균
  const months = {};
  for (const p of pts) (months[ymKey(p.date)] ??= []).push(p);
  const firstKey = ymKey(pts[0].date);
  const monthly = {};
  for (const [k, arr] of Object.entries(months)) {
    const usd = mean(arr.map((p) => p.usd)), fx = mean(arr.map((p) => p.fx));
    const krw = cfg.krw_avg_method === 'product' ? (usd * fx / OZ_G) * 1000 : mean(arr.map((p) => p.krw));
    monthly[k] = { krw, usd, fx, n: arr.length, complete: k !== firstKey || pts[0].date.getUTCDate() <= 3 };
  }
  // 추세·신호
  const N = cfg.trend_window ?? 20;
  const hDays = Math.max((prod?.lag_days ?? 45) - 30, 5);
  const h = hDays * 252 / 365;
  const th = (mc.buy_threshold_pct ?? 1) / 100, dip = (mc.dip_threshold_pct ?? 1) / 100;
  pts.forEach((p, i) => {
    if (i < N - 1) return;
    const win = pts.slice(i - N + 1, i + 1).map((x) => x.krw);
    const { b, r2 } = ols(win.map(Math.log));
    const ma20 = mean(win), ma5 = mean(win.slice(-5));
    const g = Math.exp(b * r2 * h) - 1, d = p.krw / ma20 - 1;
    let s = 'HOLD';
    if (g >= th && d <= 0) s = 'STRONG_BUY';
    else if (g >= th || (g >= 0 && d <= -dip)) s = 'BUY';
    else if (g <= -th) s = 'DEFER';
    Object.assign(p, { slope: b, r2, ma20, ma5, g, d, signal: s });
  });
  const last = pts[pts.length - 1];
  const win = pts.filter((p) => p.date >= parseDate(`${m2Key}-01`));
  return { metal, mc, prod, pts, monthly, last, win, hDays, th };
}

const SIG = {
  STRONG_BUY: ['⬆ 매수 적기', 'sig-strong', '상승추세 속 눌림목 — 계획물량 앞당겨 매입'],
  BUY: ['⬈ 분할 매수', 'sig-buy', '추세 양호 또는 단기 과매도 — 계획물량 분할 매입'],
  HOLD: ['➡ 중립 (정량 매입)', 'sig-hold', '뚜렷한 추세 없음 — 계획대로 매입'],
  DEFER: ['⬇ 매입 이연', 'sig-defer', '하락추세 — 안전재고 하한까지만 매입'],
};
// 화살표 방향: 매수(적기·분할)=위, 이연=아래, 중립=오른쪽
const SIG_DIR = { STRONG_BUY: 'up', BUY: 'up', HOLD: 'right', DEFER: 'down' };
const SIG_GROUP = { STRONG_BUY: 'buy', BUY: 'buy', HOLD: 'hold', DEFER: 'defer' };

// SVG 화살표 (x,y = 가리키는 점). up: 점 아래에서 위로, down: 점 위에서 아래로, right: 점 오른쪽
function svgArrow(x, y, dir, cls, big = false, title = '', label = '') {
  const len = big ? 34 : 22, hw = big ? 8 : 5.5, hl = big ? 11 : 8, gap = 7, sw = big ? 3.5 : 2.5;
  let shaft, head, tx, ty, anchor = 'middle';
  if (dir === 'up') {
    const tip = y + gap; shaft = [x, tip + hl, x, tip + len]; head = `${x},${tip} ${x - hw},${tip + hl} ${x + hw},${tip + hl}`; tx = x; ty = tip + len + 14;
  } else if (dir === 'down') {
    const tip = y - gap; shaft = [x, tip - hl, x, tip - len]; head = `${x},${tip} ${x - hw},${tip - hl} ${x + hw},${tip - hl}`; tx = x; ty = tip - len - 6;
  } else {
    const tip = x + gap + len; shaft = [x + gap, y, tip - hl, y]; head = `${tip},${y} ${tip - hl},${y - hw} ${tip - hl},${y + hw}`; tx = tip + 4; ty = y + 4; anchor = 'start';
  }
  const f = (v) => v.toFixed(1);
  return `<g class="arrow ${cls}${big ? ' big' : ''}"><title>${title}</title><line x1="${f(shaft[0])}" y1="${f(shaft[1])}" x2="${f(shaft[2])}" y2="${f(shaft[3])}" stroke-width="${sw}"/><polygon points="${head.split(' ').map((p) => p.split(',').map((n) => f(+n)).join(',')).join(' ')}"/>${label ? `<text x="${f(tx)}" y="${f(ty)}" text-anchor="${anchor}" class="arrow-t">${label}</text>` : ''}</g>`;
}

// ---------- 3. 제품별 시세차익 ----------
function analyzeProduct(pkey, M) {
  const p = cfg.products[pkey];
  const W = p.cost_window_days ?? ((p.raw_safety_stock_days ?? 0) + (p.product_safety_stock_days ?? 0));
  const first = M.pts[0].date;
  const out = M.win.map((pt) => {
    const sm = M.monthly[shiftYm(ymKey(pt.date), -1)];
    const sell = sm && sm.complete ? sm.krw : null;
    const c = addDays(pt.date, -p.lag_days);
    const lo = addDays(c, -W / 2), hi = addDays(c, W / 2);
    let cost = null;
    if (lo >= first) {
      let v = M.pts.filter((x) => x.date >= lo && x.date <= hi).map((x) => x.krw);
      if (!v.length) { const b = M.pts.filter((x) => x.date <= c); if (b.length) v = [b[b.length - 1].krw]; }
      cost = mean(v);
    }
    const spreadMetal = sell != null && cost != null ? sell - cost : null;
    return {
      date: pt.date, sell, cost, spreadMetal,
      spreadUnit: spreadMetal == null ? null : spreadMetal * p.metal_kg_per_unit,
      spreadProduct: spreadMetal == null || p.metal_kg_per_kg_product == null ? null : spreadMetal * p.metal_kg_per_kg_product,
      impact: spreadMetal == null ? null : (sell / cost - 1) * p.metal_cost_share * 100,
    };
  });
  const avgOf = (key, f) => mean(out.filter((o) => ymKey(o.date) === key && o[f] != null).map((o) => o[f]));
  const lastP = M.last;
  const expUnit = lastP.g == null ? null : lastP.krw * lastP.g * p.metal_kg_per_unit;
  return { pkey, p, W, out, last: out[out.length - 1], avgM1: avgOf(m1Key, 'spreadUnit'), avgMTD: avgOf(curKey, 'spreadUnit'),
    avgM1Impact: avgOf(m1Key, 'impact'), avgMTDImpact: avgOf(curKey, 'impact'), expUnit, missing: out.filter((o) => o.spreadUnit == null).length };
}

// ---------- SVG 차트 ----------
function svgChart({ dates, series = [], segs = [], marks = [], yFmt = (v) => fmt(v), height = 320, zero = false }) {
  const W = 960, H = height, L = 84, R = 70, T = 14, B = 34;
  const vals = [];
  series.forEach((s) => s.values.forEach((v) => v != null && vals.push(v)));
  segs.forEach((s) => vals.push(s.y));
  if (zero) vals.push(0);
  if (!vals.length) return '<p class="muted">차트 데이터 없음</p>';
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.01 || 1; lo -= pad; hi += pad;
  const n = dates.length;
  const X = (i) => L + (W - L - R) * (n > 1 ? i / (n - 1) : 0.5);
  const Y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  const o = [`<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" preserveAspectRatio="xMidYMid meet">`];
  for (let k = 0; k <= 5; k++) {
    const v = lo + (hi - lo) * k / 5, y = Y(v).toFixed(1);
    o.push(`<line x1="${L}" x2="${W - R}" y1="${y}" y2="${y}" class="grid"/><text x="${L - 8}" y="${+y + 4}" class="tick" text-anchor="end">${yFmt(v)}</text>`);
  }
  dates.forEach((d, i) => {
    if (i === 0 || ymKey(d) !== ymKey(dates[i - 1])) {
      const x = X(i).toFixed(1);
      o.push(`<line x1="${x}" x2="${x}" y1="${T}" y2="${H - B}" class="mline"/><text x="${+x + 4}" y="${H - 12}" class="tick">${ymLabel(ymKey(d))} ${md(d)}</text>`);
    }
  });
  let lastB = 0; dates.forEach((d, i) => { if (i && ymKey(d) !== ymKey(dates[i - 1])) lastB = i; });
  if (X(n - 1) - X(lastB) > 110) o.push(`<text x="${(W - R).toFixed(1)}" y="${H - 12}" class="tick" text-anchor="end">${md(dates[n - 1])}</text>`);
  if (zero) o.push(`<line x1="${L}" x2="${W - R}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}" class="zero"/>`);
  const bw = Math.max(2, (W - L - R) / n * 0.7);
  for (const s of series) {
    if (s.type === 'bar') {
      s.values.forEach((v, i) => {
        if (v == null) return;
        const y0 = Y(0), y1 = Y(v);
        o.push(`<rect x="${(X(i) - bw / 2).toFixed(1)}" y="${Math.min(y0, y1).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, Math.abs(y1 - y0)).toFixed(1)}" class="${v >= 0 ? 'bar-pos' : 'bar-neg'}"><title>${md(dates[i])}: ${yFmt(v)}</title></rect>`);
      });
      continue;
    }
    let dstr = '', pen = false;
    let pv = null;
    s.values.forEach((v, i) => {
      if (v == null) { pen = false; return; }
      if (pen && s.step) dstr += `L${X(i).toFixed(1)},${Y(pv).toFixed(1)}`;
      dstr += `${pen ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`; pen = true; pv = v;
    });
    o.push(`<path d="${dstr}" class="${s.cls}"/>`);
    if (s.hover) s.values.forEach((v, i) => v != null && o.push(`<circle cx="${X(i).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="5" class="hit"><title>${md(dates[i])} ${s.label}: ${yFmt(v)}</title></circle>`));
  }
  for (const s of segs) {
    const y = Y(s.y).toFixed(1);
    o.push(`<line x1="${X(s.i0).toFixed(1)}" x2="${X(s.i1).toFixed(1)}" y1="${y}" y2="${y}" class="${s.cls}"><title>${s.label}: ${yFmt(s.y)}</title></line>`);
    if (s.text) o.push(`<text x="${(X(s.i0) + 4).toFixed(1)}" y="${+y - 6}" class="seglabel ${s.cls}-t">${s.text} ${yFmt(s.y)}</text>`);
  }
  for (const m of marks) {
    const dir = m.kind === 'right' && X(m.i) > W - R - 60 ? 'up' : m.kind; // 오른쪽 끝에서는 공간이 없어 위쪽 화살표로
    o.push(svgArrow(X(m.i), Y(m.y), dir, m.cls, m.big, `${md(dates[m.i])} ${m.label}`, m.big ? m.label : ''));
  }
  o.push('</svg>');
  return o.join('');
}

const toG = (v) => (v == null ? null : v / 1000);

// 월평균 비교 꺾은선: 전전월 평균 → 전월 평균 → 당일(전일 종가), 당일 점에 매수타이밍 화살표
function monthCompareChart(M) {
  const a2 = M.monthly[m2Key], a1 = M.monthly[m1Key], L0 = M.last;
  const pts = [
    { lab: `${ymLabel(m2Key)} 평균`, sub: '전전월', krw: a2?.krw, usd: a2?.usd },
    { lab: `${ymLabel(m1Key)} 평균`, sub: `전월 · ${ymLabel(curKey)} 판매기준가`, krw: a1?.krw, usd: a1?.usd },
    { lab: `당일 시세 (${md(L0.date)})`, sub: '전일 종가', krw: L0.krw, usd: L0.usd },
  ];
  if (pts.some((p) => p.krw == null)) return '<p class="muted">월평균 비교에 필요한 데이터 부족</p>';
  const W = 960, H = 300, Lm = 90, Rm = 230, T = 52, B = 58;
  const vals = pts.map((p) => toG(p.krw));
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo) * 0.35 || hi * 0.02; lo -= pad; hi += pad;
  const X = (i) => Lm + (W - Lm - Rm) * (i / 2), Y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  const f = (v) => v.toFixed(1);
  const o = [`<svg viewBox="0 0 ${W} ${H}" class="chart cmp" role="img">`];
  for (let k = 0; k <= 4; k++) { const v = lo + (hi - lo) * k / 4, y = Y(v); o.push(`<line x1="${Lm}" x2="${W - Rm + 40}" y1="${f(y)}" y2="${f(y)}" class="grid"/><text x="${Lm - 8}" y="${f(y + 4)}" class="tick" text-anchor="end">${fmt(v)}</text>`); }
  // 판매기준가(전월 평균) 수평 점선: 전월 → 당일
  o.push(`<line x1="${f(X(1))}" x2="${f(X(2))}" y1="${f(Y(vals[1]))}" y2="${f(Y(vals[1]))}" class="basis"/>`);
  o.push(`<path d="M${pts.map((_, i) => `${f(X(i))},${f(Y(vals[i]))}`).join('L')}" class="ln-cmp"/>`);
  // 구간 변화율
  for (let i = 1; i < 3; i++) {
    const ch = (pts[i].krw / pts[i - 1].krw - 1) * 100, mx = (X(i - 1) + X(i)) / 2, my = (Y(vals[i - 1]) + Y(vals[i])) / 2;
    o.push(`<text x="${f(mx)}" y="${f(my - 10)}" text-anchor="middle" class="chg ${ch >= 0 ? 'up-t' : 'down-t'}">${sgn(ch, 2, '%')}</text>`);
  }
  pts.forEach((p, i) => {
    const x = X(i), y = Y(vals[i]);
    o.push(`<circle cx="${f(x)}" cy="${f(y)}" r="6" class="pt${i === 2 ? ' pt-now' : ''}"><title>${p.lab}: ${fmt(vals[i])}원/g · ${fmt(p.usd, 2)} USD/oz</title></circle>`);
    o.push(`<text x="${f(x)}" y="${f(y - 16)}" text-anchor="middle" class="ptval">${fmt(vals[i])}원/g</text>`);
    o.push(`<text x="${f(x)}" y="${H - 34}" text-anchor="middle" class="ptlab">${p.lab}</text><text x="${f(x)}" y="${H - 18}" text-anchor="middle" class="tick">${p.sub} · $${fmt(p.usd, 2)}</text>`);
  });
  const sig = L0.signal;
  if (sig) {
    const gap = (L0.krw / a1.krw - 1) * 100;
    const dir = SIG_DIR[sig], yc = Y(vals[2]);
    // 화살표를 당일 점 오른쪽에 세로 중앙 정렬
    if (dir === 'right') o.push(svgArrow(X(2) + 6, yc, 'right', SIG[sig][1], true, SIG[sig][0]));
    else o.push(svgArrow(X(2) + 40, dir === 'up' ? yc - 24 : yc + 24, dir, SIG[sig][1], true, SIG[sig][0]));
    o.push(`<text x="${f(X(2) + 66)}" y="${f(yc - 4)}" class="sigtxt ${SIG[sig][1]}-t">${SIG[sig][0]}</text>`);
    o.push(`<text x="${f(X(2) + 66)}" y="${f(yc + 14)}" class="tick">판매기준가 대비 ${sgn(gap, 2, '%')}</text>`);
  }
  o.push('</svg>');
  return o.join('');
}

const metalSection = (M, num) => {
  const { mc, win, monthly, last } = M;
  const dates = win.map((p) => p.date);
  const idx = (key) => { const ii = win.map((p, i) => (ymKey(p.date) === key ? i : -1)).filter((i) => i >= 0); return ii.length ? [ii[0], ii[ii.length - 1]] : null; };
  const segs = [];
  const r2 = idx(m2Key), r1 = idx(m1Key), rc = idx(curKey);
  if (r2 && monthly[m2Key]) segs.push({ i0: r2[0], i1: r2[1], y: toG(monthly[m2Key].krw), cls: 'avg2', label: `${ymLabel(m2Key)} 평균`, text: `${ymLabel(m2Key)} 평균` });
  if (r1 && monthly[m1Key]) segs.push({ i0: r1[0], i1: r1[1], y: toG(monthly[m1Key].krw), cls: 'avg1', label: `${ymLabel(m1Key)} 평균`, text: `${ymLabel(m1Key)} 평균` });
  if (rc && r1 && monthly[m1Key]) segs.push({ i0: r1[1], i1: win.length - 1, y: toG(monthly[m1Key].krw), cls: 'basis', label: `${ymLabel(curKey)} 판매기준가(=${ymLabel(m1Key)} 평균)` });
  // 매수 타이밍 화살표: 신호 그룹(매수/중립/이연)이 바뀐 날 + 전일(크게, 라벨)
  const marks = [];
  let prevGroup = null;
  win.forEach((p, i) => {
    if (!p.signal) return;
    const grp = SIG_GROUP[p.signal], isLast = i === win.length - 1;
    const changed = prevGroup !== null && grp !== prevGroup;
    prevGroup = grp;
    if (isLast) marks.push({ i, y: toG(p.krw), kind: SIG_DIR[p.signal], cls: SIG[p.signal][1], big: true, label: SIG[p.signal][0] });
    else if (changed && grp !== 'hold') marks.push({ i, y: toG(p.krw), kind: SIG_DIR[p.signal], cls: SIG[p.signal][1], big: false, label: `${SIG[p.signal][0]} 전환` });
  });
  const buyTurns = marks.filter((m) => !m.big && m.kind === 'up').length, deferTurns = marks.filter((m) => !m.big && m.kind === 'down').length;
  const chart = svgChart({
    dates, segs, marks, yFmt: (v) => fmt(v, 0),
    series: [
      { values: win.map((p) => toG(p.krw)), cls: 'ln-price', label: '종가(원/g)', hover: true },
      { values: win.map((p) => (p.ma20 ? toG(p.ma20) : null)), cls: 'ln-ma', label: 'MA20' },
    ],
  });
  const a2 = monthly[m2Key], a1 = monthly[m1Key], ac = monthly[curKey];
  const mom = a1 && a2 ? (a1.krw / a2.krw - 1) * 100 : null, momUsd = a1 && a2 ? (a1.usd / a2.usd - 1) * 100 : null;
  const vsBasis = a1 ? (last.krw / a1.krw - 1) * 100 : null;
  const sg = SIG[last.signal] ?? ['데이터 부족', 'sig-hold', `추세 계산에 ${cfg.trend_window ?? 20}영업일 필요`];
  return `
<section class="card" id="${M.metal}">
  <h2>${num}. ${esc(mc.name)} 시세 추이 · 매수 타이밍</h2>
  <div class="sigbox ${sg[1]}"><div class="sig">${sg[0]}</div><div>${sg[2]}<br><small>예상 판매기준가 대비 ${sgn(last.g != null ? last.g * 100 : null, 2, '%')} (h=${M.hDays}일 후, θ=±${fmt(M.th * 100, 1)}%) · MA20 괴리 ${sgn(last.d != null ? last.d * 100 : null, 2, '%')} · 20일 기울기 ${sgn(last.slope != null ? last.slope * 100 : null, 3, '%/일')} (R² ${fmt(last.r2, 2)})</small></div></div>
  <div class="legend"><span class="lg ln-price-l">일별 종가</span><span class="lg ln-ma-l">MA20</span><span class="lg avg2-l">${ymLabel(m2Key)} 평균</span><span class="lg avg1-l">${ymLabel(m1Key)} 평균</span><span class="lg basis-l">${ymLabel(curKey)} 판매기준가</span><span class="lg ar-buy">⬆ 매수 전환(${buyTurns}회)</span><span class="lg ar-defer">⬇ 이연 전환(${deferTurns}회)</span></div>
  <div class="chartwrap">${chart}</div>
  <p class="cap">단위: 원/g (USD/oz × 매매기준율 ÷ 31.1035). 화살표 = 매수타이밍 신호(위: 매수, 아래: 매입 이연, 오른쪽: 중립). 작은 화살표는 신호가 바뀐 날, 큰 화살표는 전일 신호. 마우스를 올리면 일자별 값 표시.</p>
  <h3>월평균 비교 — ${ymLabel(m2Key)} 평균 → ${ymLabel(m1Key)} 평균 → 당일 시세</h3>
  <div class="chartwrap">${monthCompareChart(M)}</div>
  <details><summary>상세 수치 표 (USD/oz · 원/g · 원/kg)</summary>
  <div class="tblwrap"><table>
    <thead><tr><th>구분</th><th>USD/oz</th><th>원/g</th><th>원/kg</th><th>비고</th></tr></thead>
    <tbody>
      <tr><td>${ymLabel(m2Key)} 평균 (M-2)</td><td class="num">${fmt(a2?.usd, 2)}</td><td class="num">${fmt(toG(a2?.krw))}</td><td class="num">${fmt(a2?.krw)}</td><td>${a2 ? `${a2.n}영업일` : '결측'}</td></tr>
      <tr><td>${ymLabel(m1Key)} 평균 (M-1)</td><td class="num">${fmt(a1?.usd, 2)}</td><td class="num">${fmt(toG(a1?.krw))}</td><td class="num">${fmt(a1?.krw)}</td><td>${a1 ? `${a1.n}영업일 · = ${ymLabel(curKey)} 판매기준가` : '결측'}</td></tr>
      <tr><td><b>전월 대비 (M-1 / M-2)</b></td><td class="num ${cls(momUsd)}">${sgn(momUsd, 2, '%')}</td><td class="num ${cls(mom)}" colspan="2">${sgn(mom, 2, '%')}</td><td>${mom == null ? '' : mom > 0 ? '상승 추세 — 다음 달 판매단가 인상 요인' : '하락 추세 — 다음 달 판매단가 인하 요인'}</td></tr>
      <tr><td>${ymLabel(curKey)} 누적 평균 (MTD)</td><td class="num">${fmt(ac?.usd, 2)}</td><td class="num">${fmt(toG(ac?.krw))}</td><td class="num">${fmt(ac?.krw)}</td><td>${ac ? `${ac.n}영업일` : '당월 데이터 없음'}</td></tr>
      <tr><td><b>전일 종가 (${md(last.date)})</b></td><td class="num">${fmt(last.usd, 2)}</td><td class="num">${fmt(toG(last.krw))}</td><td class="num">${fmt(last.krw)}</td><td>판매기준가 대비 <span class="${cls(vsBasis)}">${sgn(vsBasis, 2, '%')}</span></td></tr>
    </tbody></table></div></details>
</section>`;
};

const productSection = (P, M, num) => {
  const { p, out, last } = P;
  const u = p.unit_label;
  const dates = out.map((o) => o.date);
  const chartSC = svgChart({ dates, height: 260, yFmt: (v) => fmt(v, 0), series: [
    { values: out.map((o) => toG(o.sell)), cls: 'ln-sell', label: '판매기준가(원/g)', hover: true, step: true },
    { values: out.map((o) => toG(o.cost)), cls: 'ln-cost', label: '매입원가(원/g)', hover: true },
  ] });
  const chartSp = svgChart({ dates, height: 240, zero: true, yFmt: (v) => `${fmt(v / 10000, 0)}만`, series: [{ type: 'bar', values: out.map((o) => o.spreadUnit) }] });
  const tail = out.slice(-12).reverse().map((o) => `<tr><td>${md(o.date)}</td><td class="num">${fmt(o.sell)}</td><td class="num">${fmt(o.cost)}</td><td class="num ${cls(o.spreadMetal)}">${sgn(o.spreadMetal)}</td><td class="num ${cls(o.spreadUnit)}"><b>${sgn(o.spreadUnit)}</b></td>${p.metal_kg_per_kg_product != null ? `<td class="num ${cls(o.spreadProduct)}">${sgn(o.spreadProduct)}</td>` : ''}<td class="num ${cls(o.impact)}">${sgn(o.impact, 2, '%p')}</td></tr>`).join('');
  return `
<section class="card" id="${P.pkey}">
  <h2>${num}. ${esc(p.name)} — ${u}당 일별 매입/매출 시세차익</h2>
  <div class="kpis">
    <div class="kpi"><div class="k">전일 시세차익</div><div class="v ${cls(last?.spreadUnit)}">${sgn(last?.spreadUnit)}<small> 원/${u}</small></div><div class="s">${p.metal_kg_per_kg_product != null ? `<b class="${cls(last?.spreadProduct)}">${sgn(last?.spreadProduct)}원/kg-제품</b> · ` : ''}원가영향 ${sgn(last?.impact, 2, '%p')}</div></div>
    <div class="kpi"><div class="k">${ymLabel(m1Key)} 평균 차익</div><div class="v ${cls(P.avgM1)}">${sgn(P.avgM1)}<small> 원/${u}</small></div><div class="s">원가영향 ${sgn(P.avgM1Impact, 2, '%p')}</div></div>
    <div class="kpi"><div class="k">${ymLabel(curKey)} 누적 평균 차익</div><div class="v ${cls(P.avgMTD)}">${sgn(P.avgMTD)}<small> 원/${u}</small></div><div class="s">원가영향 ${sgn(P.avgMTDImpact, 2, '%p')}</div></div>
    <div class="kpi"><div class="k">오늘 매입 시 예상 차익</div><div class="v ${cls(P.expUnit)}">${sgn(P.expUnit)}<small> 원/${u}</small></div><div class="s">추세 연장 가정 (${SIG[M.last.signal]?.[0] ?? '—'})</div></div>
  </div>
  <div class="legend"><span class="lg ln-sell-l">판매기준가 (판매월의 전월 평균)</span><span class="lg ln-cost-l">매입원가 (${p.lag_days}일 전 ±${P.W / 2}일 평균)</span></div>
  <div class="chartwrap">${chartSC}</div>
  <div class="legend"><span class="lg bar-l">일별 시세차익 (원/${u}, 만원 단위 축)</span></div>
  <div class="chartwrap">${chartSp}</div>
  ${P.missing ? `<p class="cap warn">※ ${P.missing}일은 과거 이력 부족으로 차익 결측 처리(추정하지 않음).</p>` : ''}
  <div class="tblwrap"><table>
    <thead><tr><th>판매일</th><th>판매기준가<br><small>원/kg-금속</small></th><th>매입원가<br><small>원/kg-금속</small></th><th>차익<br><small>원/kg-금속</small></th><th>차익<br><small>원/${u}</small></th>${p.metal_kg_per_kg_product != null ? '<th>차익<br><small>원/kg-제품</small></th>' : ''}<th>원가영향<br><small>제조원가 대비</small></th></tr></thead>
    <tbody>${tail}</tbody></table></div>
  <p class="cap">가정: 매입→매출 ${p.lag_days}일, 원료 안전재고 ${p.raw_safety_stock_days}일 + 제품 안전재고 ${p.product_safety_stock_days}일 = 원가창 ${P.W}일(이동평균), ${u}당 금속 ${p.metal_kg_per_unit}kg, 금속원가 비중 ${fmt(p.metal_cost_share * 100)}%.${p.metal_kg_per_kg_product == null ? ' 제품 kg당 금속함량 미입력 → 원/kg-제품 미표시.' : ` 제품 kg당 금속 ${fmt(p.metal_kg_per_kg_product, 4)}kg${p.metal_kg_per_kg_product_note ? ` (${esc(p.metal_kg_per_kg_product_note)})` : ''}.`}</p>
</section>`;
};

// ---------- 실행 ----------
const G = analyzeMetal('gold'), PD = analyzeMetal('palladium');
const P1 = analyzeProduct('product1', G), P2 = analyzeProduct('product2', PD);

// 자동 요약 (사실 위주)
const sumLine = (M) => {
  const a1 = M.monthly[m1Key], a2 = M.monthly[m2Key];
  const mom = a1 && a2 ? (a1.krw / a2.krw - 1) * 100 : null;
  return `<b>${esc(M.mc.name)}</b> 전일 ${fmt(M.last.usd, 2)} USD/oz (${fmt(toG(M.last.krw))}원/g) · ${ymLabel(m1Key)} 평균 ${sgn(mom, 2, '%')} vs ${ymLabel(m2Key)} · 신호 <span class="pill ${SIG[M.last.signal]?.[1] ?? ''}">${SIG[M.last.signal]?.[0] ?? '—'}</span>`;
};
const pLine = (P) => `<b>${esc(P.p.name)}</b> 전일 시세차익 <span class="${cls(P.last?.spreadUnit)}">${sgn(P.last?.spreadUnit)}원/${P.p.unit_label}</span> (원가영향 ${sgn(P.last?.impact, 2, '%p')}), ${ymLabel(curKey)} 누적 평균 ${sgn(P.avgMTD)}원`;

// ---------- 검증가: 코멘트 숫자 ↔ 본문 계산값 대조용 사실값(facts) ----------
const facts = [];
const addF = (label, v) => { if (v != null && Number.isFinite(v)) facts.push({ label, v }); };
for (const [, k, name, , , kind] of IND) {
  const v = prev[k]; if (v == null) continue;
  addF(name, v);
  const p = prevWith(k);
  if (p) { addF(`${name} 전일대비`, v - p[k]); addF(`${name} 전일대비%`, (v / p[k] - 1) * 100); if (kind === 'bp') addF(`${name} 변동bp`, (v - p[k]) * 100); }
  if (kind === 'flow') addF(`${name} 5일누적`, rows.slice(-5).map((r) => r[k]).filter((x) => x != null).reduce((s, x) => s + x, 0));
}
for (const M of [G, PD]) {
  const n = M.mc.name, a2 = M.monthly[m2Key], a1 = M.monthly[m1Key], ac = M.monthly[curKey], L0 = M.last;
  for (const [tag, a] of [[ymLabel(m2Key), a2], [ymLabel(m1Key), a1], [`${ymLabel(curKey)}MTD`, ac]]) {
    if (!a) continue; addF(`${n} ${tag}평균 USD`, a.usd); addF(`${n} ${tag}평균 원/g`, toG(a.krw)); addF(`${n} ${tag}평균 원/kg`, a.krw);
  }
  if (a1 && a2) { addF(`${n} 전월대비% (원화)`, (a1.krw / a2.krw - 1) * 100); addF(`${n} 전월대비% (USD)`, (a1.usd / a2.usd - 1) * 100); }
  if (a1) addF(`${n} 판매기준가 대비%`, (L0.krw / a1.krw - 1) * 100);
  addF(`${n} 예상상승률%`, L0.g * 100); addF(`${n} MA20괴리%`, L0.d * 100); addF(`${n} 20일기울기%/일`, L0.slope * 100); addF(`${n} R²`, L0.r2);
  addF(`${n} MA20 원/g`, toG(L0.ma20));
  M.win.forEach((p, i) => {
    addF(`${n} ${md(p.date)} USD`, p.usd); addF(`${n} ${md(p.date)} 원/g`, toG(p.krw));
    const q = M.win[i - 1];
    if (q) { addF(`${n} ${md(p.date)} 일간변동% USD`, (p.usd / q.usd - 1) * 100); addF(`${n} ${md(p.date)} 일간변동% 원화`, (p.krw / q.krw - 1) * 100); addF(`${n} ${md(p.date)} MA20괴리%`, p.d != null ? p.d * 100 : null); }
  });
  const recent = M.win.slice(-20).map((p) => p.usd);
  addF(`${n} 20일 최고 USD`, Math.max(...recent)); addF(`${n} 20일 최저 USD`, Math.min(...recent));
}
for (const P of [P1, P2]) {
  const n = P.p.name, L1 = P.last ?? {};
  addF(`${n} 전일 차익/${P.p.unit_label}`, L1.spreadUnit); addF(`${n} 전일 차익/kg-금속`, L1.spreadMetal); addF(`${n} 전일 차익/kg-제품`, L1.spreadProduct);
  addF(`${n} 전일 원가영향%p`, L1.impact); addF(`${n} 판매기준가 원/kg`, L1.sell); addF(`${n} 매입원가 원/kg`, L1.cost);
  addF(`${n} 판매기준가 원/g`, toG(L1.sell)); addF(`${n} 매입원가 원/g`, toG(L1.cost));
  addF(`${n} 전월 평균 차익`, P.avgM1); addF(`${n} 당월 평균 차익`, P.avgMTD); addF(`${n} 전월 원가영향`, P.avgM1Impact); addF(`${n} 당월 원가영향`, P.avgMTDImpact);
  addF(`${n} 오늘 매입 예상 차익`, P.expUnit);
  addF(`${n} 금속원가비중%`, P.p.metal_cost_share * 100); addF(`${n} 금속함량`, P.p.metal_kg_per_unit); addF(`${n} 제품kg당 금속`, P.p.metal_kg_per_kg_product);
}
const ver = verifyNotes(notes, facts);

// 자동 채점 (Rubric R1~R7, 객관 항목)
const gap = Math.round((reportDate - prev.date) / 86400000);
const score = [
  ['R1 데이터 완전성·출처', 2.0, Math.max(0, 2.0 - 0.25 * missingIndicators), missingIndicators ? `전일 결측 ${missingIndicators}건` : '15개 항목 완비'],
  ['R2 데이터 정확성', 2.0, val.critical ? 0 : (flag('--warnings-reviewed') ? 2.0 : Math.max(0, 2.0 - 0.25 * val.warning)), val.critical ? `critical ${val.critical}건` : val.warning ? (flag('--warnings-reviewed') ? `경고 ${val.warning}건 교차확인 완료` : `미확인 경고 ${val.warning}건`) : '이상 없음'],
  ['R3 시세차트·월평균 비교', 1.5, [G, PD].reduce((s, M) => s - (M.monthly[m1Key] && M.monthly[m2Key] && M.last.slope != null ? 0 : 0.75), 1.5), '금·Pd 차트/M-1·M-2/추세'],
  ['R4 매수타이밍 신호', 1.5, [G, PD].reduce((s, M) => s - (M.last.signal ? 0 : 0.75), 1.5), '신호+근거수치+마커'],
  ['R5 제품별 시세차익', 1.5, Math.max(0, [P1, P2].reduce((s, P) => s - (P.last?.spreadUnit == null ? 0.75 : 0) - (P.missing ? 0.25 : 0), 1.5)), [P1, P2].map((P) => `${P.pkey} 결측 ${P.missing}일`).join(', ')],
  ['R6 가독성·해석', 1.0, notes.length >= 3 && notes.length <= 5 ? 1.0 : notes.length ? 0.75 : 0.25, notes.length ? `분석 코멘트 ${notes.length}줄` : '분석 코멘트 없음'],
  ['R7 적시성·재현성', 0.5, gap <= 3 ? 0.5 : gap <= 5 ? 0.25 : 0, `전일 데이터 ${gap}일 전`],
];
let total = score.reduce((s, r) => s + r[2], 0);
const verFail = ver.mismatched.length > 0;
const capped = val.critical > 0 || verFail; // 데이터 critical 또는 코멘트 수치 불일치 = 치명 결함
if (capped) total = Math.min(total, 7.0);
const verHtml = !notes.length ? '<li>분석가 코멘트 없음 — 검증 대상 없음</li>'
  : verFail ? ver.mismatched.map((r) => `<li class="critical">[불일치] ${r.line}번째 코멘트의 "${esc(r.token)}" — 본문 계산값에서 찾을 수 없음</li>`).join('')
  : `<li>코멘트 숫자 ${ver.checked}개 모두 본문 계산값과 일치</li>`;
const pass = total >= 9.5 && !capped;

const issuesHtml = val.issues.filter((i) => i.severity !== 'info').map((i) => `<li class="${i.severity}">[${i.severity}] ${esc(i.msg)}</li>`).join('') || '<li>이상 없음</li>';
const now = new Date();

const html = `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>귀금속 일일보고 ${iso(reportDate)}</title>
<style>
:root{--bg:#f6f7f9;--card:#fff;--fg:#1d2330;--muted:#6b7385;--line:#e3e6ec;--grid:#eef0f4;
--price:#1f5fbf;--ma:#9aa3b5;--avg2:#8a5cc7;--avg1:#d9822b;--basis:#d9822b;--up:#c62828;--down:#1565c0;
--pos:#2e7d32;--neg:#c62828;--sell:#d9822b;--cost:#1f5fbf;--strong:#1b7f3b;--buy:#58a55c;--hold:#7a8396;--defer:#c62828}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#12151b;--card:#1b1f27;--fg:#e6e9ef;--muted:#9aa3b5;--line:#2c323d;--grid:#242a33;
--price:#6ea8ff;--ma:#6b7385;--avg2:#b48cf0;--avg1:#f0a35a;--basis:#f0a35a;--up:#ff6b6b;--down:#6ea8ff;--pos:#5cc26a;--neg:#ff6b6b;--sell:#f0a35a;--cost:#6ea8ff}}
:root[data-theme="dark"]{--bg:#12151b;--card:#1b1f27;--fg:#e6e9ef;--muted:#9aa3b5;--line:#2c323d;--grid:#242a33;--price:#6ea8ff;--ma:#6b7385;--avg2:#b48cf0;--avg1:#f0a35a;--basis:#f0a35a;--up:#ff6b6b;--down:#6ea8ff;--pos:#5cc26a;--neg:#ff6b6b;--sell:#f0a35a;--cost:#6ea8ff}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.55 "Pretendard","Malgun Gothic","Apple SD Gothic Neo",system-ui,sans-serif}
main{max-width:1040px;margin:0 auto;padding:20px 16px 48px}
header h1{font-size:22px;margin:0 0 4px}header .meta{color:var(--muted);font-size:13px}
.banner{background:#fff3cd;color:#6b4e00;border:1px solid #f0d78c;padding:10px 14px;border-radius:8px;margin:12px 0;font-weight:600}
.banner.bad{background:#fde2e2;color:#8a1c1c;border-color:#f3b0b0}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:18px;margin:16px 0}
h2{font-size:17px;margin:0 0 12px}
ul.sum{margin:0;padding-left:18px}ul.sum li{margin:4px 0}
.tblwrap{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:13px}
th,td{padding:7px 8px;border-bottom:1px solid var(--line);text-align:left;white-space:nowrap}th{color:var(--muted);font-weight:600}
td.num{text-align:right;font-variant-numeric:tabular-nums}td.grp{color:var(--muted)}td.unit,td.src{color:var(--muted);font-size:12px}td.src{white-space:normal;min-width:140px;max-width:260px}
.up{color:var(--up)}.down{color:var(--down)}.muted{color:var(--muted)}
.chartwrap{width:100%;overflow:hidden}.chart{width:100%;height:auto;display:block}
.chart .grid{stroke:var(--grid)}.chart .mline{stroke:var(--line);stroke-dasharray:3 3}.chart .zero{stroke:var(--muted)}
.chart .tick{fill:var(--muted);font-size:11px}.chart .seglabel{font-size:11px;font-weight:600}
.chart path{fill:none;stroke-width:2;stroke-linejoin:round}
.ln-price{stroke:var(--price)}.ln-ma{stroke:var(--ma)!important;stroke-dasharray:4 3;stroke-width:1.5!important}
.ln-sell{stroke:var(--sell)}.ln-cost{stroke:var(--cost)}
.chart .avg2{stroke:var(--avg2);stroke-width:2.5}.chart .avg1{stroke:var(--avg1);stroke-width:2.5}.chart .basis{stroke:var(--basis);stroke-width:2;stroke-dasharray:6 4}
.avg2-t{fill:var(--avg2)}.avg1-t,.basis-t{fill:var(--avg1)}
.chart .hit{fill:transparent}.chart .hit:hover{fill:var(--price)}
.bar-pos{fill:var(--pos)}.bar-neg{fill:var(--neg)}
.arrow line{stroke:currentColor}.arrow polygon{fill:currentColor}.arrow .arrow-t{fill:currentColor;font-size:12px;font-weight:700}
.arrow.sig-strong{color:var(--strong)}.arrow.sig-buy{color:var(--buy)}.arrow.sig-hold{color:var(--hold)}.arrow.sig-defer{color:var(--defer)}
.chart .arrow{border:0}.arrow.big polygon{stroke:var(--card);stroke-width:1}
.ar-buy{color:var(--strong)}.ar-defer{color:var(--defer)}.ar-buy::before,.ar-defer::before{display:none}
h3{font-size:14px;margin:18px 0 4px}
.chart.cmp .ln-cmp{stroke:var(--price);stroke-width:3}
.chart.cmp .pt{fill:var(--card);stroke:var(--price);stroke-width:3}.chart.cmp .pt-now{fill:var(--price)}
.chart.cmp .ptval{fill:var(--fg);font-size:13px;font-weight:700}.chart.cmp .ptlab{fill:var(--fg);font-size:12px;font-weight:600}
.chart.cmp .chg{font-size:13px;font-weight:700}.up-t{fill:var(--up)}.down-t{fill:var(--down)}
.chart.cmp .sigtxt{font-size:15px;font-weight:700}.sig-strong-t{fill:var(--strong)}.sig-buy-t{fill:var(--buy)}.sig-hold-t{fill:var(--hold)}.sig-defer-t{fill:var(--defer)}
details{margin-top:8px}summary{cursor:pointer;color:var(--muted);font-size:13px}
.legend{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:12px;color:var(--muted);margin:10px 0 4px}
.lg::before{content:"";display:inline-block;width:18px;height:3px;margin-right:6px;vertical-align:middle;background:currentColor}
.ln-price-l::before{background:var(--price)}.ln-ma-l::before{background:var(--ma)}.avg2-l::before{background:var(--avg2)}.avg1-l::before{background:var(--avg1)}
.basis-l::before{background:repeating-linear-gradient(90deg,var(--basis) 0 6px,transparent 6px 10px)}.mk-l::before{display:none}.mk-l{color:var(--strong)}
.ln-sell-l::before{background:var(--sell)}.ln-cost-l::before{background:var(--cost)}.bar-l::before{background:linear-gradient(90deg,var(--pos) 50%,var(--neg) 50%);height:8px}
.cap{color:var(--muted);font-size:12px;margin:6px 0 10px}.cap.warn{color:var(--up)}
.sigbox{display:flex;gap:14px;align-items:center;border-radius:10px;padding:12px 14px;margin-bottom:6px;border:1px solid var(--line)}
.sigbox .sig{font-weight:700;font-size:16px;white-space:nowrap}
.sig-strong{border-left:6px solid var(--strong)}.sig-strong .sig{color:var(--strong)}
.sig-buy{border-left:6px solid var(--buy)}.sig-buy .sig{color:var(--buy)}
.sig-hold{border-left:6px solid var(--hold)}.sig-hold .sig{color:var(--hold)}
.sig-defer{border-left:6px solid var(--defer)}.sig-defer .sig{color:var(--defer)}
.pill{padding:1px 8px;border-radius:999px;border:1px solid var(--line);font-size:12px;font-weight:600}
.pill.sig-strong{color:var(--strong)}.pill.sig-buy{color:var(--buy)}.pill.sig-hold{color:var(--hold)}.pill.sig-defer{color:var(--defer)}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}
.kpi{border:1px solid var(--line);border-radius:10px;padding:10px 12px}.kpi .k{color:var(--muted);font-size:12px}
.kpi .v{font-size:18px;font-weight:700;font-variant-numeric:tabular-nums}.kpi .v small{font-size:11px;font-weight:400;color:var(--muted)}.kpi .s{font-size:12px;color:var(--muted)}
.score td.num{width:80px}.pass{color:var(--pos);font-weight:700}.fail{color:var(--neg);font-weight:700}
li.critical{color:var(--neg)}li.warning{color:#b26a00}
footer{color:var(--muted);font-size:12px;margin-top:20px}
@media (max-width:640px){.kpis{grid-template-columns:repeat(2,1fr)}.sigbox{flex-direction:column;align-items:flex-start}header h1{font-size:19px}}
</style></head><body><main>
<header><h1>${esc(cfg.report_title ?? '귀금속 일일보고')}</h1>
<div class="meta">보고일 ${iso(reportDate)} · 전일 기준 ${iso(prev.date)} · 비교기간 ${ymLabel(m2Key)} vs ${ymLabel(m1Key)} · 환율 ${esc(cfg.fx_basis ?? '매매기준율')}</div></header>
${cfg.is_sample ? '<div class="banner">SAMPLE — 합성 테스트 데이터입니다. 실제 의사결정에 사용하지 마십시오.</div>' : ''}
${capped ? '<div class="banner bad">검증 실패(critical) — 발행 불가 초안입니다. 하단 품질 점검을 확인하십시오.</div>' : ''}

<section class="card"><h2>요약</h2><ul class="sum">
<li>${sumLine(G)}</li><li>${sumLine(PD)}</li><li>${pLine(P1)}</li><li>${pLine(P2)}</li>
</ul>${notes.length ? `<h2 style="margin-top:14px">분석가 코멘트</h2><ul class="sum">${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}</section>

<section class="card"><h2>1. 주요경제지표 (전일현황 · ${iso(prev.date)})</h2><div class="tblwrap"><table>
<thead><tr><th>구분</th><th>지표</th><th>전일</th><th>단위</th><th>전일 대비</th><th>출처</th></tr></thead><tbody>
${indRows}
</tbody></table></div><p class="cap">금리 변동은 bp, 스프레드 음수 = 장단기 역전. 외국인 순매수 +는 순매수.</p></section>

${metalSection(G, 2)}
${metalSection(PD, 3)}
${productSection(P1, G, 4)}
${productSection(P2, PD, 5)}

<section class="card"><h2>6. 가정 · 품질 점검</h2>
<ul class="sum">
<li>판매단가 = 판매월의 <b>전월 평균</b> 귀금속 시세 + 가공비 → 시세차익 = 판매기준가 − 매입원가(시간차 전 시점, 안전재고 기간 이동평균).</li>
<li>매수 신호: 최근 ${cfg.trend_window ?? 20}영업일 로그가격 OLS 기울기 × R²로 판매기준 형성 시점(금 +${G.hDays}일, Pd +${PD.hDays}일)까지 연장한 예상 상승률과 MA20 괴리로 판정.</li>
<li>원화환산 = USD/oz × 매매기준율 ÷ 31.1035, 월평균은 ${cfg.krw_avg_method === 'product' ? '월평균USD × 월평균환율' : '일별 원화가격의 단순평균'}.</li>
</ul>
<h2 style="margin-top:14px">데이터 검증 (선별가)</h2><ul class="sum">${issuesHtml}</ul>
<h2 style="margin-top:14px">내용 검증 (검증가)</h2><ul class="sum">${verHtml}</ul>
<h2 style="margin-top:14px">자체 채점 (10점 만점, 발행 기준 9.5)</h2>
<div class="tblwrap"><table class="score"><thead><tr><th>항목</th><th>배점</th><th>점수</th><th>근거</th></tr></thead><tbody>
${score.map((r) => `<tr><td>${r[0]}</td><td class="num">${fmt(r[1], 1)}</td><td class="num">${fmt(r[2], 2)}</td><td>${esc(r[3])}</td></tr>`).join('')}
<tr><td><b>합계</b></td><td class="num">10.0</td><td class="num"><b>${fmt(total, 2)}</b></td><td class="${pass ? 'pass' : 'fail'}">${pass ? '발행 가능' : capped ? `치명 결함(${[val.critical ? '데이터 critical' : '', verFail ? '코멘트 수치 불일치' : ''].filter(Boolean).join(', ')}) — 발행 금지` : '9.5 미달 — 보완 필요'}</td></tr>
</tbody></table></div></section>

<footer>본 보고서의 매수 신호는 사내 원료 구매 타이밍 판단을 돕는 통계적 참고 지표이며 투자 권유가 아닙니다. 실제 매입 결정은 구매·재무 승인 절차를 따릅니다.<br>
생성 ${now.toISOString().replace('T', ' ').slice(0, 16)} UTC · precious-metal-daily-report</footer>
</main>
<script type="application/json" id="report-facts">${JSON.stringify({ facts, notes }).replace(/</g, '\\u003c')}</script>
</body></html>`;

fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
fs.writeFileSync(outPath, html, 'utf8');
console.log(JSON.stringify({
  out: outPath, prev_date: iso(prev.date), score: +total.toFixed(2), pass, capped,
  validation: { critical: val.critical, warning: val.warning },
  verification: { notes_numbers_checked: ver.checked, mismatched: ver.mismatched.map((r) => `${r.line}번째 줄: ${r.token}`) },
  gold: { signal: G.last.signal, g_pct: +(G.last.g * 100).toFixed(2), m1_vs_m2_pct: G.monthly[m1Key] && G.monthly[m2Key] ? +((G.monthly[m1Key].krw / G.monthly[m2Key].krw - 1) * 100).toFixed(2) : null },
  palladium: { signal: PD.last.signal, g_pct: +(PD.last.g * 100).toFixed(2) },
  product1_last_spread: P1.last?.spreadUnit != null ? Math.round(P1.last.spreadUnit) : null,
  product2_last_spread: P2.last?.spreadUnit != null ? Math.round(P2.last.spreadUnit) : null,
  score_detail: score.map((r) => ({ item: r[0], max: r[1], got: r[2], note: r[3] })),
}, null, 2));
