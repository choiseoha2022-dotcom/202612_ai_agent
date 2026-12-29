// rows.json을 노션에 새 행으로 추가한다. 기존 행은 수정하거나 삭제하지 않는다. --check를 붙이면 검사만 한다.
import fs from 'node:fs';
import { PENDING, ROWS, secrets, hide, readState, writeState } from './common.mjs';

const COLS = { 말머리: 'select', 제목: 'title', 발신자: 'rich_text', 회사명: 'rich_text', 날짜: 'date', '내용 요약': 'rich_text' };
const db = process.env.NOTION_DATABASE_ID;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stop = (m) => { console.log(`중단: ${hide(m)}`); process.exit(1); };
const api = async (method, path, body) => {
  for (let i = 0; ; i++) {
    const r = await fetch(`https://api.notion.com/v1/${path}`, { method, headers: { Authorization: `Bearer ${process.env.NOTION_TOKEN}`, 'Notion-Version': '2022-06-28', 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    if (r.status === 429 && i < 5) { await sleep((Number(r.headers.get('retry-after')) || 1) * 1000); continue; }
    const j = await r.json();
    if (!r.ok) throw new Error(`노션 ${r.status} ${j.code} ${j.message}`);
    return j;
  }
};
const toProp = (type, v) => (type === 'select' ? { select: { name: v } } : type === 'date' ? { date: { start: v } } : { [type]: [{ text: { content: v } }] });
const toText = (p) => (p.type === 'select' ? p.select?.name : p.type === 'date' ? p.date?.start : p[p.type].map((t) => t.plain_text).join('')) ?? '';
const keyOf = (o) => Object.keys(COLS).map((c) => o[c]).join('\u0001');
const readAll = async () => {
  const out = [];
  let cursor;
  do {
    const j = await api('POST', `databases/${db}/query`, { page_size: 100, ...(cursor && { start_cursor: cursor }) });
    out.push(...j.results.map((x) => Object.fromEntries(Object.keys(COLS).map((c) => [c, toText(x.properties[c])]))));
    cursor = j.has_more ? j.next_cursor : null;
  } while (cursor);
  return out;
};

try {
  if (!process.env.NOTION_TOKEN || !db) stop('E-13 노션 환경변수가 비어 있음');
  const { ranAt, complete, mails } = JSON.parse(fs.readFileSync(PENDING, 'utf8'));
  const rows = mails.length ? JSON.parse(fs.readFileSync(ROWS, 'utf8')) : [];

  // 1) 모든 메일이 정확히 한 번씩 들어갔는지, 빈 칸이나 계정 정보가 없는지 검사
  const ids = rows.flatMap((r) => r.ids || []);
  const missing = mails.filter((m) => !ids.includes(m.id));
  if (missing.length) stop(`행에 빠진 메일 ${missing.length}건: ${missing.map((m) => `${m.received} ${m.subject}`).join(' / ')}`);
  if (new Set(ids).size !== ids.length || ids.length !== mails.length) stop('같은 메일이 두 번 들어갔거나 목록에 없는 메일이 있음');
  for (const r of rows) {
    if (!r.ids?.length) stop(`ids가 없는 행: ${r.제목}`);
    for (const c of Object.keys(COLS)) if (typeof r[c] !== 'string' || !r[c].trim() || r[c].length > 1900) stop(`"${c}" 값이 비었거나 너무 긺: ${r.제목}`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.날짜)) stop(`날짜 형식 오류: ${r.제목}`);
    if (r.말머리.includes(',')) stop(`말머리에 쉼표를 쓸 수 없음: ${r.제목}`);
    if (secrets.some((s) => JSON.stringify(r).includes(s))) stop(`계정 정보가 들어 있는 행: ${r.제목}`);
  }
  // 2) 데이터베이스 구조 검사 (구조는 바꾸지 않음)
  const props = (await api('GET', `databases/${db}`)).properties;
  const bad = Object.entries(COLS).filter(([c, t]) => props[c]?.type !== t).map(([c]) => c);
  if (bad.length) stop(`E-14 노션 열이 없거나 유형이 다름: ${bad.join(', ')}`);
  if (process.argv.includes('--check')) { console.log(`검사 통과: 메일 ${mails.length}통, ${rows.length}행 (노션에는 쓰지 않음)`); process.exit(0); }

  // 3) 추가. 한 행을 넣을 때마다 기록하므로 중간에 멈춰도 이어서 할 수 있음
  const have = new Set((await readAll()).map(keyOf));
  const state = readState();
  let added = 0, skipped = 0;
  for (const r of rows) {
    if (r.ids.every((id) => state.done[id]) || have.has(keyOf(r))) skipped++;
    else {
      try {
        await api('POST', 'pages', { parent: { database_id: db }, properties: Object.fromEntries(Object.entries(COLS).map(([c, t]) => [c, toProp(t, r[c])])) });
      } catch (e) { stop(`E-15 ${rows.length}행 중 ${added + skipped}행까지 처리한 뒤 실패: ${e.message}`); }
      added++;
      await sleep(350);
    }
    for (const id of r.ids) state.done[id] = r.날짜;
    writeState(state);
  }
  // 4) 다시 읽어 확인
  const after = await readAll();
  const set = new Set(after.map(keyOf));
  const ok = rows.filter((r) => set.has(keyOf(r))).length;
  if (complete && ok === rows.length) { state.lastRun = ranAt; writeState(state); } // 한 계정이라도 실패했으면 다음에 다시 찾도록 남겨 둔다
  console.log(`추가 ${added}행, 중복 건너뜀 ${skipped}행, 확인 ${ok}/${rows.length}행, 노션 전체 ${after.length}행`);
} catch (e) { stop(e.message); }
