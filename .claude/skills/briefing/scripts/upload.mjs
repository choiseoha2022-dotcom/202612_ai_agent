// 노션 "데일리 브리핑" DB 업로드
// 입력: briefing_rows.json = { date: "YYYY-MM-DD", rows: [{ "제목": "[업무]…", "요약 내용": "…" }, …] }
// 사용법: node upload.mjs --check   (검사만)
//         node upload.mjs           (같은 날짜 기록이 있으면 멈춤)
//         node upload.mjs --replace (사용자가 기존 기록 업데이트를 승인한 경우에만: 기존 기록을 휴지통으로 옮기고 새로 기록)
import fs from 'node:fs';
import { ENV, hide, notion, title, ROWS, sleep } from './common.mjs';

const CHECK = process.argv.includes('--check'), REPLACE = process.argv.includes('--replace');
const stop = (m) => { console.log('중단:', m); process.exit(1); };
if (!ENV.briefing?.NOTION_TOKEN) stop('briefing.env 설정 없음');
if (!fs.existsSync(ROWS)) stop('briefing_rows.json 없음');
const { date, rows } = JSON.parse(fs.readFileSync(ROWS, 'utf8'));
const DB = ENV.briefing.NOTION_DATABASE_ID;

// 검사: 형식, 정렬([업무] → [개인]), 민감 정보
if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) stop('date 형식 오류');
if (!Array.isArray(rows) || !rows.length) stop('rows가 비어 있음 (일정이 없으면 [오늘 일정 없음] 1행)');
let seenPersonal = false;
rows.forEach((r, i) => {
  const t = r['제목'] || '', s = r['요약 내용'] || '';
  if (!t || !s) stop(`${i + 1}행: 빈 값`);
  if (!(t.startsWith('[업무]') || t.startsWith('[개인]') || t === '[오늘 일정 없음]')) stop(`${i + 1}행: 제목은 [업무]/[개인]으로 시작해야 함`);
  if (t.startsWith('[개인]')) seenPersonal = true;
  if (t.startsWith('[업무]') && seenPersonal) stop(`${i + 1}행: [업무]가 [개인]보다 뒤에 있음`);
  if (hide(t) !== t || hide(s) !== s) stop(`${i + 1}행: 민감 정보 포함`);
  if (s.length > 1900) stop(`${i + 1}행: 요약 내용이 너무 김`);
});

const existing = (await notion('briefing', `databases/${DB}/query`, { method: 'POST',
  body: JSON.stringify({ filter: { property: '날짜', date: { equals: date } }, page_size: 100 }) })).results;
console.log(`날짜 ${date} / 올릴 행 ${rows.length}개 / 같은 날짜 기존 기록 ${existing.length}건`);
rows.forEach((r, i) => console.log(`  ${i + 1}. ${r['제목']} | ${r['요약 내용']}`));
if (CHECK) { console.log('검사 통과 (업로드 안 함)'); process.exit(0); }
if (existing.length && !REPLACE) stop('같은 날짜 기록이 이미 있음. 사용자에게 업데이트 여부를 먼저 확인하세요.');

if (REPLACE) for (const p of existing) {
  await notion('briefing', `pages/${p.id}`, { method: 'PATCH', body: JSON.stringify({ archived: true }) });
  console.log('기존 기록 휴지통 이동:', title(p, '제목'));
}
for (const r of rows) {
  await notion('briefing', 'pages', { method: 'POST', body: JSON.stringify({ parent: { database_id: DB }, properties: {
    '제목': { title: [{ text: { content: r['제목'] } }] },
    '날짜': { date: { start: date } },
    '요약 내용': { rich_text: [{ text: { content: r['요약 내용'] } }] } } }) });
  await sleep(100);
}
const after = (await notion('briefing', `databases/${DB}/query`, { method: 'POST',
  body: JSON.stringify({ filter: { property: '날짜', date: { equals: date } }, page_size: 100 }) })).results;
const ok = rows.every((r) => after.some((p) => title(p, '제목') === r['제목']));
console.log(`[검증] 같은 날짜 기록 ${after.length}건 / 올린 행 모두 확인: ${ok ? 'OK' : '불일치'}`);
if (!ok) process.exit(1);
