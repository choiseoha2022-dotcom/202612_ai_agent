// 최근 3일(72시간) 중 아직 노션에 정리하지 않은 메일을 읽기 전용으로 모은다. 노션과 메일함은 바꾸지 않는다.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { WORK, PENDING, ROWS, hide, mask, kst, readState } from './common.mjs';

const DAYS = 3;
const now = new Date(); // 명령을 실행한 순간
const from = new Date(now - DAYS * 86400e3);
const state = readState();
const lastRun = state.lastRun ? new Date(state.lastRun) : from;
const searchFrom = new Date(Math.min(from, lastRun) - 86400e3); // Gmail 날짜 비교 시간대 차이 때문에 하루 더 앞에서 찾는다

const pending = [];
const report = [];
for (const [prefix, name] of [['NAVER', '네이버'], ['GOOGLE', '구글']]) {
  const [user, pass, host] = ['EMAIL', 'PASSWORD', 'IMAP_SERVER'].map((k) => process.env[`${prefix}_${k}`]);
  if (!user || !pass || !host) { report.push({ account: name, ok: false, error: 'E-02 환경변수가 비어 있음' }); continue; }
  const client = new ImapFlow({ host, port: 993, secure: true, auth: { user, pass }, logger: false });
  client.on('error', () => {});
  const found = [];
  let older = 0, already = 0;
  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX', { readOnly: true });
    try {
      const uids = await client.search({ since: searchFrom }, { uid: true });
      if (uids?.length) {
        for await (const msg of client.fetch(uids, { uid: true, source: true, internalDate: true }, { uid: true })) {
          const at = new Date(msg.internalDate); // 메일함에 실제로 도착한 시각
          if (at > now) continue;
          const mail = await simpleParser(msg.source);
          const sender = mail.from?.value?.[0] || {};
          const id = createHash('sha256').update(`${prefix}|${mail.messageId || `${at.toISOString()}|${sender.address}|${mail.subject}`}`).digest('hex').slice(0, 24);
          if (at < from) { if (at > lastRun && !state.done[id]) older++; continue; }
          if (state.done[id]) { already++; continue; }
          const subject = mask(mail.subject || '').trim();
          const head = subject.match(/^\[?([^\[\]]{1,12})\]\s*/);
          const text = (mail.text || '').replace(/<!--[\s\S]*?-->/g, '').replace(/\[?https?:\/\/\S+\]?/g, '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
          found.push({
            id, account: name, received: kst(at), date: kst(at).slice(0, 10),
            head: head ? head[1].trim() : '-', subject: head ? subject.slice(head[0].length) : subject,
            from: mask(sender.name && !sender.name.includes('@') ? sender.name : (sender.address || '').split('@')[0]),
            domain: (sender.address || '').split('@')[1] || '',
            attachments: (mail.attachments || []).filter((a) => !a.related).map((a) => mask(a.filename || '(이름 없음)')),
            text: mask(text).slice(0, 6000),
          });
        }
      }
    } finally { lock.release(); }
    await client.logout();
    pending.push(...found);
    report.push({ account: name, ok: true, new: found.length, already, olderThan3Days: older });
  } catch (e) {
    client.close();
    report.push({ account: name, ok: false, error: `${e.authenticationFailed ? 'E-03 로그인 실패' : 'E-04/E-12 연결 또는 처리 오류'}: ${hide(e.message)}` });
  }
}
pending.sort((a, b) => a.received.localeCompare(b.received));
fs.mkdirSync(WORK, { recursive: true });
fs.rmSync(ROWS, { force: true }); // 이전 실행의 결과가 섞이지 않게 한다
fs.writeFileSync(PENDING, JSON.stringify({ ranAt: now.toISOString(), complete: report.every((r) => r.ok), mails: pending }, null, 1));
console.log(JSON.stringify({ 조회범위: `${kst(from)} ~ ${kst(now)} (KST)`, 첫_미정리_메일: pending[0]?.received || '없음', 새로_정리할_메일: pending.length, 계정별: report, 메일파일: PENDING, 작성할_행파일: ROWS }, null, 1));
