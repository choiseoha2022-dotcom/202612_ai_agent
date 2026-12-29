// 조회 전용: 오늘 메일 + 오늘 일정 + 날씨 + 데일리 브리핑 DB의 같은 날짜 기록 확인
// 사용법: node gather.mjs [YYYY-MM-DD]   (생략 시 오늘, KST)
// 어느 단계가 실패해도 멈추지 않고 errors에 사유를 남긴다.
import fs from 'node:fs';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { ENV, hide, mask, kst, todayKst, weekday, notion, title, blockText, GATHER } from './common.mjs';

const DATE = process.argv[2] || todayKst();
const out = { date: DATE, weekday: weekday(DATE), ranAt: kst(new Date()), errors: {}, mails: [], events: [], weather: null, briefingExisting: [] };
const fail = (k, e) => { out.errors[k] = hide(e?.message || String(e)); };

// 1) 메일 (읽기 전용, 해당 날짜 00:00 KST부터)
async function mails(prefix, label) {
  const e = ENV.email;
  if (!e || !e[`${prefix}_EMAIL`] || !e[`${prefix}_PASSWORD`]) throw new Error(`email.env의 ${prefix} 설정 없음`);
  const start = new Date(`${DATE}T00:00:00+09:00`), end = new Date(start.getTime() + 86400e3);
  const c = new ImapFlow({ host: e[`${prefix}_IMAP_SERVER`], port: 993, secure: true,
    auth: { user: e[`${prefix}_EMAIL`], pass: e[`${prefix}_PASSWORD`] }, logger: false });
  await c.connect();
  const lock = await c.getMailboxLock('INBOX', { readOnly: true });
  try {
    const uids = await c.search({ since: new Date(start.getTime() - 86400e3) }, { uid: true });
    if (uids.length) for await (const m of c.fetch(uids, { uid: true, internalDate: true, source: true }, { uid: true })) {
      if (m.internalDate < start || m.internalDate >= end) continue;
      const p = await simpleParser(m.source);
      out.mails.push({ account: label, date: kst(m.internalDate), from: mask(p.from?.text || ''), subject: mask(p.subject || ''),
        attachments: (p.attachments || []).map((a) => mask(a.filename || '')),
        body: mask((p.text || '').replace(/\n{3,}/g, '\n\n').trim()).slice(0, 3000) });
    }
  } finally { lock.release(); await c.logout(); }
}
for (const [p, l] of [['NAVER', '네이버'], ['GOOGLE', '구글']]) {
  try { await mails(p, l); } catch (e) { fail(`메일(${l})`, e); }
}
out.mails.sort((a, b) => a.date.localeCompare(b.date));

// 2) 일정 (노션 "일정 관리", 해당 날짜와 겹치는 일정 + 메모)
try {
  if (!ENV.calendar?.NOTION_TOKEN) throw new Error('calendar.env 설정 없음');
  const q = await notion('calendar', `databases/${ENV.calendar.NOTION_DATABASE_ID}/query`, { method: 'POST',
    body: JSON.stringify({ page_size: 100, filter: { and: [
      { property: '날짜', date: { on_or_before: DATE } },
      { property: '날짜', date: { on_or_after: new Date(new Date(`${DATE}T00:00:00+09:00`).getTime() - 31 * 86400e3).toISOString().slice(0, 10) } }] } }) });
  for (const p of q.results) {
    const d = p.properties['날짜'].date; const s = d.start.slice(0, 10), en = (d.end || d.start).slice(0, 10);
    if (!(s <= DATE && en >= DATE)) continue;
    const ch = await notion('calendar', `blocks/${p.id}/children`);
    out.events.push({ name: title(p, '일정'), start: d.start, end: d.end, allDay: !d.start.includes('T'),
      category: p.properties['카테고리'].select?.name || '', done: p.properties['완료'].checkbox,
      memo: ch.results.map(blockText).filter(Boolean).map(mask) });
  }
  out.events.sort((a, b) => (a.allDay ? '0' : a.start).localeCompare(b.allDay ? '0' : b.start));
} catch (e) { fail('일정', e); }

// 3) 날씨 (서울 좌표, 현재 + 3시간 간격 예보 중 해당 날짜분)
try {
  const K = ENV.weather?.OPENWEATHER_API_KEY; if (!K) throw new Error('weather.env의 OPENWEATHER_API_KEY 없음');
  const base = 'https://api.openweathermap.org/data/2.5', qs = `lat=37.5665&lon=126.9780&units=metric&lang=kr&appid=${K}`;
  const get = async (u) => { const r = await fetch(`${base}/${u}?${qs}`); const j = await r.json(); if (!r.ok) throw new Error(`날씨 API ${r.status} ${j.message || ''}`); return j; };
  const cur = await get('weather'), fc = await get('forecast');
  out.weather = { source: 'OpenWeatherMap', region: '서울 (37.5665, 126.9780)',
    current: { time: kst(new Date(cur.dt * 1000)), desc: cur.weather?.[0]?.description, temp: cur.main?.temp, humidity: cur.main?.humidity, wind: cur.wind?.speed },
    forecast: fc.list.map((x) => ({ time: kst(new Date(x.dt * 1000)), desc: x.weather?.[0]?.description, main: x.weather?.[0]?.main,
      temp: x.main.temp, humidity: x.main.humidity, pop: Math.round((x.pop || 0) * 100), rain3h: x.rain?.['3h'] || 0, snow3h: x.snow?.['3h'] || 0, wind: x.wind.speed }))
      .filter((x) => x.time.slice(0, 10) === DATE || x.time.slice(0, 10) === new Date(new Date(`${DATE}T12:00:00+09:00`).getTime() + 86400e3).toISOString().slice(0, 10)) };
} catch (e) { fail('날씨', e); }

// 4) 데일리 브리핑 DB: 같은 날짜 기록 확인 (중복 업로드 방지)
try {
  if (!ENV.briefing?.NOTION_TOKEN) throw new Error('briefing.env 설정 없음');
  const q = await notion('briefing', `databases/${ENV.briefing.NOTION_DATABASE_ID}/query`, { method: 'POST',
    body: JSON.stringify({ filter: { property: '날짜', date: { equals: DATE } }, page_size: 100 }) });
  out.briefingExisting = q.results.map((p) => ({ title: title(p, '제목') }));
} catch (e) { fail('데일리 브리핑 DB', e); }

fs.writeFileSync(GATHER, JSON.stringify(out, null, 1));
console.log(`날짜: ${DATE} (${out.weekday}) / 조회 시각(KST): ${out.ranAt}`);
console.log(`메일 ${out.mails.length}통 / 일정 ${out.events.length}건 / 날씨 예보 ${out.weather?.forecast.length ?? 0}구간 / 브리핑 DB 같은 날짜 기록 ${out.briefingExisting.length}건`);
for (const [k, v] of Object.entries(out.errors)) console.log(`[조회 실패: ${k}] ${v}`);
console.log('결과 파일: gather.json (임시 폴더, 내용은 Read로 확인)');
