#!/usr/bin/env node
// 선별가용 데이터 검증기 (Node.js 표준 기능만 사용)
// usage: node validate_data.mjs --data data/market_history.csv --date 2026-12-02 [--config config.json]
// exit code: 0 = OK/경고만, 2 = critical 존재
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const COLUMNS = ['sp500', 'kospi_foreign_net', 'ust10y', 'ust2y', 'kr10y', 'kr3y',
  'usdkrw', 'jpykrw', 'dubai', 'gold', 'palladium', 'nickel', 'copper'];
export const REQUIRED = ['usdkrw', 'gold', 'palladium'];

const RANGE = {
  sp500: [1000, 20000], kospi_foreign_net: [-100000, 100000], ust10y: [-1, 15], ust2y: [-1, 15],
  kr10y: [-1, 15], kr3y: [-1, 15], usdkrw: [900, 2500], jpykrw: [500, 1600], dubai: [10, 250],
  gold: [500, 20000], palladium: [200, 6000], nickel: [5000, 100000], copper: [2000, 30000],
};
const JUMP = { sp500: 0.07, usdkrw: 0.03, jpykrw: 0.04, dubai: 0.12, gold: 0.05, palladium: 0.10, nickel: 0.12, copper: 0.08 };
const BP_JUMP = { ust10y: 0.40, ust2y: 0.40, kr10y: 0.40, kr3y: 0.40 }; // %p

export function parseDate(s) {
  const [y, m, d] = s.trim().split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
export const iso = (d) => d.toISOString().slice(0, 10);
export const addDays = (d, n) => new Date(d.getTime() + n * 86400000);

export function loadRows(path) {
  const text = fs.readFileSync(path, 'utf8').replace(/^﻿/, '');
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  const head = lines[0].split(',').map((h) => h.trim());
  const rows = lines.slice(1).map((line) => {
    const cells = line.split(',');
    const r = {};
    head.forEach((h, i) => {
      const v = (cells[i] ?? '').trim();
      if (h === 'date') r.date = parseDate(v);
      else r[h] = (v === '' || v === 'NA' || v === '-') ? null : Number(v.replace(/"/g, ''));
    });
    return r;
  });
  rows.sort((a, b) => a.date - b.date);
  return { head, rows };
}

export function validate(rows, head, reportDate, cfg = {}) {
  const issues = [];
  const add = (severity, code, msg) => issues.push({ severity, code, msg });

  for (const c of COLUMNS) if (!head.includes(c)) add(REQUIRED.includes(c) ? 'critical' : 'warning', 'MISSING_COLUMN', `컬럼 없음: ${c}`);

  const seen = new Set();
  for (const r of rows) {
    if (isNaN(r.date)) { add('critical', 'BAD_DATE', '날짜 파싱 실패 행 존재'); continue; }
    const k = iso(r.date);
    if (seen.has(k)) add('critical', 'DUP_DATE', `중복 날짜: ${k}`);
    seen.add(k);
    for (const c of COLUMNS) {
      if (r[c] != null && Number.isNaN(r[c])) add('critical', 'NOT_NUMBER', `${k} ${c} 숫자 아님`);
    }
  }

  const past = rows.filter((r) => r.date < reportDate);
  const future = rows.filter((r) => r.date >= reportDate);
  if (future.length) add('info', 'FUTURE_ROWS', `보고일 이후 ${future.length}행은 계산에서 제외`);
  if (!past.length) { add('critical', 'NO_DATA', '보고일 이전 데이터 없음'); return summarize(issues); }

  const prev = past[past.length - 1];
  const gap = Math.round((reportDate - prev.date) / 86400000);
  if (gap > 5) add('critical', 'STALE', `전일 데이터가 ${gap}일 전(${iso(prev.date)}) — 최신 데이터 수집 필요`);
  else if (gap > 3) add('warning', 'STALE', `전일 데이터가 ${gap}일 전(${iso(prev.date)}) — 연휴 여부 확인`);

  for (const c of COLUMNS) {
    if (prev[c] == null) add(REQUIRED.includes(c) ? 'critical' : 'warning', 'MISSING_VALUE', `전일(${iso(prev.date)}) ${c} 결측`);
  }

  // 범위·급변: 최근 70행만 점검(오래된 이력은 이미 검증됨)
  const recent = past.slice(-70);
  for (let i = 0; i < recent.length; i++) {
    const r = recent[i]; const k = iso(r.date);
    for (const c of COLUMNS) {
      const v = r[c]; if (v == null) continue;
      const [lo, hi] = RANGE[c];
      if (v < lo || v > hi) add('critical', 'OUT_OF_RANGE', `${k} ${c}=${v} 범위(${lo}~${hi}) 밖 — 단위 확인`);
    }
    if (i === 0) continue;
    const p = recent[i - 1];
    for (const [c, th] of Object.entries(JUMP)) {
      if (r[c] == null || p[c] == null) continue;
      const ch = r[c] / p[c] - 1;
      if (Math.abs(ch) > th) add('warning', 'JUMP', `${k} ${c} 전일대비 ${(ch * 100).toFixed(1)}% — 2차 출처 교차확인`);
    }
    for (const [c, th] of Object.entries(BP_JUMP)) {
      if (r[c] == null || p[c] == null) continue;
      if (Math.abs(r[c] - p[c]) > th) add('warning', 'JUMP', `${k} ${c} ${((r[c] - p[c]) * 100).toFixed(0)}bp 변동 — 교차확인`);
    }
  }

  // 이력 길이: 제품 원가 계산에 필요한 과거 데이터
  const rd = reportDate;
  const m2Start = new Date(Date.UTC(rd.getUTCFullYear(), rd.getUTCMonth() - 2, 1));
  let need = 0;
  for (const p of Object.values(cfg.products ?? {})) {
    const w = p.cost_window_days ?? ((p.raw_safety_stock_days ?? 0) + (p.product_safety_stock_days ?? 0));
    need = Math.max(need, (p.lag_days ?? 0) + w / 2);
  }
  const needDate = addDays(m2Start, -Math.ceil(need));
  if (rows[0].date > needDate) add('warning', 'SHORT_HISTORY', `시세차익 전 구간 계산에 ${iso(needDate)}부터 이력 필요 (현재 ${iso(rows[0].date)}~) — 앞 구간은 결측 처리`);

  return summarize(issues, prev);
}

function summarize(issues, prev) {
  const count = (s) => issues.filter((i) => i.severity === s).length;
  return { prev_date: prev ? iso(prev.date) : null, critical: count('critical'), warning: count('warning'), info: count('info'), issues };
}

function arg(name, def) {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : def;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const data = arg('--data', 'data/market_history.csv');
  const date = arg('--date', iso(new Date()));
  const cfgPath = arg('--config');
  const cfg = cfgPath ? JSON.parse(fs.readFileSync(cfgPath, 'utf8')) : {};
  const { head, rows } = loadRows(data);
  const res = validate(rows, head, parseDate(date), cfg);
  console.log(JSON.stringify(res, null, 2));
  process.exit(res.critical > 0 ? 2 : 0);
}
