#!/usr/bin/env node
// ✅ 검증가(Verifier)용 내용 검증기 — 요약·분석가 코멘트의 숫자가 보고서 본문 계산값과 일치하는지,
//    보고서 구조가 온전한지 점검한다. build_report.mjs가 import해서 채점에 반영하고, 단독 실행도 된다.
// usage: node verify_report.mjs --report reports/2026-12-02.html
// exit code: 0 = 통과, 2 = 불일치/구조 결함 존재
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

// 날짜·기간·개수처럼 '사실값'이 아닌 숫자를 거르는 단위 (숫자 바로 뒤)
const EXEMPT_SUFFIX = /^(영업일|일|주|개월|월|년|회|줄|건|시|분|차|kg|g\b|Y|M|D|bbl|배)/;
// 숫자 바로 앞이 글자(제품1, MA20, R²…)면 이름의 일부이므로 제외
const NAME_PREFIX = /[A-Za-z가-힣²]$/;

/** 코멘트 문장에서 검증 대상 숫자 토큰을 뽑는다 */
export function extractTokens(text) {
  const t = text.replace(/[−–]/g, '-');
  const re = /([+-]?)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s*(%p|%|bp|만원|원|달러|USD)?/g;
  const out = [];
  let m;
  while ((m = re.exec(t))) {
    const start = m.index, before = t.slice(Math.max(0, start - 2), start), after = t.slice(re.lastIndex, re.lastIndex + 4);
    const raw = m[0].trim();
    if (/\d\/$/.test(before) || /^\/\d/.test(t.slice(re.lastIndex))) continue;                // 날짜 11/20, 12/1
    if (NAME_PREFIX.test(t.slice(Math.max(0, start - 1), start)) && !m[1]) continue;        // 제품1, MA20, 10Y 앞 글자
    if (!m[4] && EXEMPT_SUFFIX.test(after)) continue;                                        // 20일, 2주, 11월
    if (/^\s*대/.test(after)) continue;                                                      // 3,700달러대 (임계값 표현)
    if (/약\s*$/.test(t.slice(Math.max(0, start - 3), start))) continue;                    // '약 3%' 근사 표현은 검증 제외
    const intPart = m[2].replace(/,/g, ''), dec = m[3] ? m[3].length : 0;
    let v = Number(`${intPart}${m[3] ? '.' + m[3] : ''}`);
    if (m[1] === '-') v = -v;
    out.push({ raw, value: v, dec, unit: m[4] || '', signed: m[1] !== '' });
  }
  return out;
}

/** 토큰이 facts(숫자 배열, {v, label}) 중 하나와 표시 자릿수 기준으로 일치하는지 */
export function matchToken(tok, facts) {
  const scale = tok.unit === '만원' ? 1e4 : 1;
  const cands = [];
  for (const f of facts) {
    if (f.v == null || !Number.isFinite(f.v)) continue;
    const fv = f.v / scale;
    const r = Number(fv.toFixed(tok.dec));
    const tv = tok.value;
    if (r === tv || (!tok.signed && Math.abs(r) === Math.abs(tv))) cands.push(f.label);
  }
  return cands;
}

export function verifyNotes(lines, facts) {
  const results = [];
  lines.forEach((line, li) => {
    for (const tok of extractTokens(line)) {
      const hit = matchToken(tok, facts);
      results.push({ line: li + 1, token: tok.raw, ok: hit.length > 0, matched: hit.slice(0, 2) });
    }
  });
  return { checked: results.length, mismatched: results.filter((r) => !r.ok), results };
}

/** HTML 구조 점검: 필수 섹션·NaN/undefined·빈 차트 */
export function checkHtml(html) {
  const issues = [];
  const must = ['주요경제지표', '금 (Au) 시세 추이', '팔라듐 (Pd) 시세 추이', '월평균 비교', '시세차익', '자체 채점'];
  for (const k of must) if (!html.includes(k)) issues.push(`필수 섹션 누락: ${k}`);
  const body = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '');
  if (/\bNaN\b/.test(body)) issues.push('본문에 NaN 표시');
  if (/\bundefined\b/.test(body)) issues.push('본문에 undefined 표시');
  if (body.includes('차트 데이터 없음')) issues.push('비어 있는 차트 존재');
  if ((body.match(/<svg/g) || []).length < 8) issues.push('차트 수 부족(8개 미만)');
  return issues;
}

function arg(n) { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : null; }

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const path = arg('--report');
  if (!path) { console.error('usage: node verify_report.mjs --report reports/R.html'); process.exit(1); }
  const html = fs.readFileSync(path, 'utf8');
  const m = html.match(/<script type="application\/json" id="report-facts">([\s\S]*?)<\/script>/);
  if (!m) { console.error('보고서에 검증용 데이터(report-facts)가 없습니다 — 최신 build_report.mjs로 다시 생성하세요.'); process.exit(2); }
  const { facts, notes } = JSON.parse(m[1]);
  const v = verifyNotes(notes, facts);
  const structural = checkHtml(html);
  const res = { report: path, notes_numbers_checked: v.checked, mismatched: v.mismatched, structural_issues: structural, pass: !v.mismatched.length && !structural.length };
  console.log(JSON.stringify(res, null, 2));
  process.exit(res.pass ? 0 : 2);
}
