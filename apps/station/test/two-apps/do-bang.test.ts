// @ts-nocheck
// Chỉ để đo (xem tools-do/README.md), không gộp vào `int`.
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { BoardSnapshotSchema, STATION_PROTOCOL } from '@aidev/contracts';
import { it } from 'vitest';
import { readSnapshot } from '../../src/board/view.ts';
import { twoApps } from './office.ts';
import { seed } from '../../../../tools-do/seed.mjs';
const rest = (ms) => new Promise((r) => setTimeout(r, ms));
const med = (xs) => { const s = [...xs].sort((a, b) => a - b); return `${Math.round(s[s.length >> 1])} (${Math.round(s[0])}–${Math.round(s.at(-1))})`; };
const many = async (n, f) => { const out = []; for (let i = 0; i < n; i++) { const t = performance.now(); await f(i); out.push(performance.now() - t); } return med(out); };
it.each([500, 5000])('đo %i thẻ', async (n) => {
  const { station, an, binh } = await twoApps();
  const ids = Object.fromEntries(station.db().prepare('SELECT name, id FROM members').all().map((m) => [m.name === 'An' ? 'an' : 'binh', m.id]));
  const pid = seed(path.join(station.dir, 'station.db'), n, ids);
  const get = () => new Promise((ok, no) => https.get(`${station.address}/v1/projects/${pid}/board`, { rejectUnauthorized: false, headers: { authorization: `Bearer ${an.key()}`, 'x-aidev-station-protocol': String(STATION_PROTOCOL) } }, (r) => { const p = []; r.on('data', (d) => p.push(d)).on('end', () => ok({ status: r.statusCode, body: Buffer.concat(p).toString() })); }).on('error', no));
  const first = await get();
  if (first.status !== 200) throw new Error(`${first.status} ${first.body.slice(0, 300)}`);
  const out = { 'số thẻ': n, 'MB': (Buffer.byteLength(first.body) / 1e6).toFixed(2) };
  out['trạm: đọc DB, ms'] = await many(9, () => readSnapshot(station.db(), pid, Date.now()));
  out['trạm trả cả bảng qua HTTPS, ms'] = await many(9, get);
  const raw = JSON.parse(first.body);
  out['app: kiểm schema, ms'] = await many(9, () => BoardSnapshotSchema.parse(raw));
  const a = an.addProject('web', null, pid), b = binh.addProject('web', null, pid);
  const board = () => binh.query('board.get', { projectId: b });
  let t = performance.now();
  await board();
  out['board.get lần đầu, tải từ trạm, ms'] = Math.round(performance.now() - t);
  await an.query('board.get', { projectId: a });
  await rest(1500);
  out['board.get đã có bản sao, ms'] = await many(9, board);
  const { db } = binh.engine().services;
  const real = db.prepare.bind(db); let settings = 0, all = 0;
  db.prepare = (sql) => { all++; if (/FROM settings\b/.test(sql)) settings++; return real(sql); };
  await board();
  db.prepare = real;
  Object.assign(out, { 'số lần đọc cài đặt trong một board.get': settings, 'số câu SQL trong một board.get': all });
  const { card } = (await board()).board.cards.find((c) => c.card.state === 'backlog');
  const { criteria, workflow, size, mode, assigneeId, request } = card;
  let rev = card.rev; const seen = [];
  for (let i = 0; i < 7; i++) {
    t = performance.now();
    await an.command('board.card.save', { projectId: a, cardId: card.id, expectedRev: rev, draft: { title: `Đổi ${i}`, criteria, workflow, size, mode, assigneeId, request } });
    for (;;) { const c = (await board()).board.cards.find((x) => x.card.id === card.id).card; if (c.title === `Đổi ${i}`) { rev = c.rev; break; } await rest(5); }
    seen.push(performance.now() - t);
    await rest(1200);
  }
  out['An lưu thẻ → engine của Bình đọc ra bản mới, ms'] = med(seen);
  const text = JSON.stringify(out, null, 1);
  fs.writeFileSync(path.join(process.env.DO_RA ?? os.tmpdir(), `do-engine-${n}.json`), text);
  process.stderr.write(`${text}\n`);
}, 300_000);
