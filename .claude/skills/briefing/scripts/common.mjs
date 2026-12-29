// 공통: 설정 파일 읽기(값은 출력하지 않음), 민감 정보 가리기, 노션 호출, 시간 처리
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const CONFIG = path.resolve(here, '../../../../Ai-Agent/config');

// 설정 파일을 process.env에 섞지 않고 파일별로 따로 읽는다 (노션 DB가 파일마다 다름)
export function readEnv(name) {
  const p = path.join(CONFIG, name);
  if (!fs.existsSync(p)) return null;
  const out = {};
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

export const ENV = {
  email: readEnv('email.env'),
  calendar: readEnv('calendar.env'),
  weather: readEnv('weather.env'),
  briefing: readEnv('briefing.env'),
};

const secrets = Object.values(ENV)
  .filter(Boolean)
  .flatMap((e) => Object.entries(e)
    .filter(([k]) => /EMAIL|PASSWORD|TOKEN|DATABASE_ID|API_KEY|SECRET/.test(k))
    .flatMap(([k, v]) => {
      const list = [v];
      if (/EMAIL/.test(k)) list.push(v.split('@')[0]);
      if (/DATABASE_ID/.test(k) && /^[0-9a-f]{32}$/i.test(v)) list.push(v.replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5'));
      return list;
    }))
  .filter((s) => s && s.length >= 3)
  .sort((a, b) => b.length - a.length);

export const hide = (v) => secrets.reduce((t, s) => t.split(s).join('[숨김]'), String(v ?? ''));
export const mask = (v) => hide(v)
  .replace(/[\u034f\u00ad\u200b-\u200f\ufeff\u2060]+/g, '')
  .replace(/0\d{1,2}[- ]?\d{3,4}[- ]?\d{4}/g, '[전화번호 숨김]')
  .replace(/((?:비밀번호|인증번호|인증 ?코드|code)\D{0,12})(?=[A-Za-z]*\d)[A-Za-z0-9]{4,}/gi, '$1[숨김]')
  .replace(/\d{10,}/g, '[번호 숨김]');

// 작업 파일은 프로젝트 밖 임시 폴더에만 둔다 (메일 본문 보호)
export const WORK = path.join(os.tmpdir(), 'briefing');
fs.mkdirSync(WORK, { recursive: true });
export const GATHER = path.join(WORK, 'gather.json');
export const ROWS = path.join(WORK, 'briefing_rows.json');
export const EVENTS = path.join(WORK, 'new_events.json');

export const kst = (d) => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
export const todayKst = () => kst(new Date()).slice(0, 10);
export const weekday = (ymd) => new Date(`${ymd}T12:00:00+09:00`).toLocaleDateString('ko-KR', { weekday: 'short', timeZone: 'Asia/Seoul' });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function notion(envName, pathPart, opt = {}) {
  const e = ENV[envName];
  const h = { Authorization: `Bearer ${e.NOTION_TOKEN}`, 'Notion-Version': '2022-06-28', 'Content-Type': 'application/json' };
  for (let i = 0; i < 4; i++) {
    const r = await fetch(`https://api.notion.com/v1/${pathPart}`, { ...opt, headers: h });
    if (r.status === 429) { await sleep(1500); continue; }
    const j = await r.json();
    await sleep(350);
    if (!r.ok) throw new Error(hide(`노션 ${r.status} ${j.code || ''} ${j.message || ''}`));
    return j;
  }
  throw new Error('노션 호출 한도 초과(429)');
}

export const title = (p, col) => (p.properties[col]?.title || []).map((t) => t.plain_text).join('');
export const blockText = (b) => (b[b.type]?.rich_text || []).map((t) => t.plain_text).join('');
