// 공통: 설정 읽기, 민감 정보 가리기, 정리 기록(state.json) 관리
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
process.loadEnvFile(path.resolve(here, '../../../../Ai-Agent/config/email.env'));

export const STATE = path.join(here, 'state.json');
export const WORK = path.join(os.tmpdir(), 'email-summary-daily'); // 메일 본문은 프로젝트 밖 임시 폴더에만 둔다
export const PENDING = path.join(WORK, 'pending.json');
export const ROWS = path.join(WORK, 'rows.json');

const env = process.env;
export const secrets = ['NAVER', 'GOOGLE']
  .flatMap((p) => [env[`${p}_EMAIL`], env[`${p}_PASSWORD`], (env[`${p}_EMAIL`] || '').split('@')[0]])
  .concat(env.NOTION_TOKEN, env.NOTION_DATABASE_ID)
  .filter((s) => s && s.length >= 3)
  .sort((a, b) => b.length - a.length);

export const hide = (v) => secrets.reduce((t, s) => t.split(s).join('[계정 정보 숨김]'), String(v ?? ''));
export const mask = (v) => hide(v)
  .replace(/[͏­​-‏﻿⁠]+/g, '')
  .replace(/0\d{1,2}[- ]?\d{3,4}[- ]?\d{4}/g, '[전화번호 숨김]')
  .replace(/((?:비밀번호|인증번호|인증 ?코드|code)\D{0,12})(?=[A-Za-z]*\d)[A-Za-z0-9]{4,}/gi, '$1[숨김]')
  .replace(/\d{10,}/g, '[번호 숨김]');
export const kst = (d) => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');

export const readState = () => (fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : { lastRun: null, done: {} });
export const writeState = (s) => {
  fs.writeFileSync(`${STATE}.tmp`, JSON.stringify(s, null, 1));
  fs.renameSync(`${STATE}.tmp`, STATE);
};
