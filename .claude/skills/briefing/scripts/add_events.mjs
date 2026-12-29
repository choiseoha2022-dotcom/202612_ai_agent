// 노션 "일정 관리" DB에 일정 등록 — 사용자가 승인한 일정만 넣는다 (Calendar_Manager.md 5장)
// 입력: new_events.json = [{ "일정": "…", "start": "YYYY-MM-DD" 또는 "YYYY-MM-DDTHH:MM:00+09:00", "end": 선택, "카테고리": "업무", "memo": ["장소: …", …] }]
// 사용법: node add_events.mjs --check (미리보기·중복·충돌 확인만) / node add_events.mjs (등록)
import fs from 'node:fs';
import { ENV, notion, title, blockText, EVENTS } from './common.mjs';

const CHECK = process.argv.includes('--check');
const stop = (m) => { console.log('중단:', m); process.exit(1); };
if (!ENV.calendar?.NOTION_TOKEN) stop('calendar.env 설정 없음');
if (!fs.existsSync(EVENTS)) stop('new_events.json 없음');
const items = JSON.parse(fs.readFileSync(EVENTS, 'utf8'));
const DB = ENV.calendar.NOTION_DATABASE_ID;

const db = await notion('calendar', `databases/${DB}`);
const cats = db.properties['카테고리'].select.options.map((o) => o.name);
const all = (await notion('calendar', `databases/${DB}/query`, { method: 'POST', body: JSON.stringify({ page_size: 100 }) })).results;
const range = (s, e) => [s, e || s];
const overlap = (a, b) => {
  const [as, ae] = range(a.start, a.end), [bs, be] = range(b.start, b.end);
  const dayOnly = !as.includes('T') || !bs.includes('T');
  return dayOnly ? as.slice(0, 10) <= be.slice(0, 10) && bs.slice(0, 10) <= ae.slice(0, 10)
    : new Date(as) < new Date(be === bs ? new Date(new Date(bs).getTime() + 3600e3) : be) && new Date(bs) < new Date(ae === as ? new Date(new Date(as).getTime() + 3600e3) : ae);
};
let problem = false;
for (const it of items) {
  if (!it['일정'] || !it.start || !Array.isArray(it.memo)) stop('항목 형식 오류');
  if (!cats.includes(it['카테고리'])) { console.log(`⚠️ ${it['일정']}: 카테고리 "${it['카테고리']}" 없음 (있는 값: ${cats.join(', ')})`); problem = true; }
  const dup = all.filter((p) => title(p, '일정') === it['일정'] && p.properties['날짜'].date?.start.slice(0, 10) === it.start.slice(0, 10));
  const hit = all.filter((p) => p.properties['날짜'].date && overlap(it, p.properties['날짜'].date) && !dup.includes(p));
  console.log(`- ${it['일정']} | ${it.start}${it.end ? ' ~ ' + it.end : ''} | ${it['카테고리']} | 중복 ${dup.length} / 겹침 ${hit.map((p) => title(p, '일정')).join(', ') || '없음'}`);
  it.memo.forEach((m) => console.log(`    · ${m}`));
  if (dup.length || hit.length) problem = true;
}
if (CHECK) { console.log(problem ? '⚠️ 중복·충돌·카테고리 문제 있음 → 사용자 확인 필요' : '검사 통과 (등록 안 함)'); process.exit(0); }
if (problem && !process.argv.includes('--force')) stop('중복·충돌·카테고리 문제가 있음. 사용자 선택을 받은 뒤 --force로 실행하세요.');
for (const it of items) {
  const p = await notion('calendar', 'pages', { method: 'POST', body: JSON.stringify({ parent: { database_id: DB }, properties: {
    '일정': { title: [{ text: { content: it['일정'] } }] }, '날짜': { date: { start: it.start, ...(it.end ? { end: it.end } : {}) } },
    '카테고리': { select: { name: it['카테고리'] } }, '완료': { checkbox: false } },
    children: it.memo.map((t) => ({ object: 'block', type: 'bulleted_list_item', bulleted_list_item: { rich_text: [{ type: 'text', text: { content: t } }] } })) }) });
  const ch = await notion('calendar', `blocks/${p.id}/children`);
  const okMemo = ch.results.map(blockText).join('\n') === it.memo.join('\n');
  console.log(`등록 OK: ${it['일정']} / 메모 확인 ${okMemo ? 'OK' : '불일치'}`);
}
