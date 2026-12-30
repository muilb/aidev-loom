// AC-17-10, AC-17-14, AC-17-17 (phần trạm), F17 R25, R30: nhận lệnh và trả dữ liệu, qua HTTPS thật.
import { request } from 'node:https';
import { BoardSnapshotSchema, CardLogSchema, STATION_LIMITS, STATION_PATHS, StationProjectSchema } from '@aidev/contracts';
import { createInvite, lastSeq, listDevices, readEpoch, revokeDevice } from '@aidev/station-board';
import { countCards, draft, newId, sprint } from '@aidev/station-board/testing';
import { expect, it } from 'vitest';
import { VERSION, callStation, errorCode } from './client.ts';
import { cert, create, live } from './live.ts';

const PROJECT = { key: 'WS', name: 'web-shop', repoUrl: null };

async function board() {
  const s = await live();
  const [an, binh] = [s.device('An'), s.device('Bình')];
  const projectId = await create(an, 'project.create', PROJECT);
  const newCard = (over = {}) => create(an, 'card.create', { projectId, draft: draft({ assigneeId: an.member.id, ...over }) });
  return { ...s, an, binh, projectId, newCard };
}

it('ảnh chụp bảng có project, thành viên, sprint, thẻ kèm máy đang giữ và số thay đổi cuối', async () => {
  const s = await board();
  const sprintId = await create(s.an, 'sprint.open', { projectId: s.projectId, sprint: sprint() });
  const [doing, idle] = [await s.newCard({ title: 'A' }), await s.newCard({ title: 'B' })];
  await s.an.send('card.move', { cardId: doing, expectedRev: 1, to: 'ready' });
  const claimed = await s.an.send('card.claim', { cardId: doing, expectedRev: 2 });
  expect(claimed).toMatchObject({ ok: true, claimToken: expect.any(String) });

  const { status, json } = await s.binh.get(STATION_PATHS.board(s.projectId));
  const snapshot = BoardSnapshotSchema.parse(json);
  expect(status).toBe(200);
  expect(snapshot).toMatchObject({
    epoch: readEpoch(s.db), seq: claimed.ok ? claimed.seq : -1, project: { ...PROJECT, id: s.projectId }, sprints: [{ id: sprintId, state: 'open' }],
    members: [{ name: 'An', devices: [{ id: s.an.deviceId, name: 'Máy An' }] }, { name: 'Bình' }],
  });
  expect(snapshot.cards.map((c) => [c.card.id, c.claim?.deviceId ?? null]).sort()).toEqual([[doing, s.an.deviceId], [idle, null]].sort());
  expect(JSON.stringify(json)).not.toContain(claimed.ok ? claimed.claimToken : '');
  expect(StationProjectSchema.array().parse((await s.binh.get(STATION_PATHS.projects)).json)).toEqual([{ ...PROJECT, id: s.projectId }]);
  expect(CardLogSchema.parse((await s.binh.get(STATION_PATHS.cardLog(doing))).json).history.map((h) => h.action)).toEqual(['card.create', 'card.move', 'card.claim']);
});

it('AC-17-10: gửi lại cùng mã lệnh → cùng kết quả, không làm hai lần; máy khác dùng trùng mã thì không nhận kết quả của máy này', async () => {
  const s = await board();
  await create(s.an, 'sprint.open', { projectId: s.projectId, sprint: sprint() });
  const cardId = await s.newCard();
  await s.an.send('card.move', { cardId, expectedRev: 1, to: 'ready' });
  const [commandId, input] = [newId(1), { cardId, expectedRev: 2 }];
  const first = await s.an.send('card.claim', input, commandId);
  expect(first).toMatchObject({ ok: true, claimToken: expect.any(String) });
  s.clock.now += 60_000;
  expect(await s.an.send('card.claim', input, commandId)).toEqual(first);
  expect(await s.binh.send('card.claim', input, commandId)).toEqual({ ok: false, error: { code: 'move_refused', refusal: 'claimed' } });

  const comment = newId(2);
  await Promise.all([1, 2, 3].map(() => s.an.send('card.comment', { cardId, text: 'Một lần' }, comment)));
  expect(CardLogSchema.parse((await s.an.get(STATION_PATHS.cardLog(cardId))).json).comments).toHaveLength(1);
});

it('T-17-68: lịch sử thẻ sau một số → chỉ các dòng sau số đó, không kèm bình luận; số sai → `invalid_input`', async () => {
  const s = await board();
  const cardId = await s.newCard();
  for (const text of ['Một', 'Hai']) await s.an.send('card.comment', { cardId, text });
  const read = async (after?: number) => CardLogSchema.parse((await s.an.get(STATION_PATHS.cardLog(cardId, after))).json);
  const all = await read();
  expect([all.comments.length, all.history.map((h) => h.action)]).toEqual([2, ['card.create', 'card.comment', 'card.comment']]);
  expect(await read(0)).toEqual({ comments: [], history: all.history });
  expect(await read(all.history[0]?.seq)).toEqual({ comments: [], history: all.history.slice(1) });
  expect(await read(all.history[2]?.seq)).toEqual({ comments: [], history: [] });
  for (const bad of ['', '-1', '1.5', 'x']) expect(errorCode((await s.an.get(`${STATION_PATHS.cardLog(cardId)}?historyAfter=${bad}`)).json), bad).toBe('invalid_input');
});

it('R25: lệnh bị từ chối cũng được nhớ; sau 30 ngày thì quên', async () => {
  const s = await board();
  const commandId = newId(1);
  const refused = await s.an.send('project.create', PROJECT, commandId);
  expect(refused).toEqual({ ok: false, error: { code: 'project_exists' } });
  const remembered = () => s.db.prepare('SELECT 1 FROM applied_commands WHERE command_id = ?').get(commandId) !== undefined;
  s.clock.now += 30 * 24 * 3_600_000;
  await s.newCard();
  expect(remembered()).toBe(true);
  s.clock.now += 1;
  await s.newCard();
  expect(remembered()).toBe(false);
});

it('AC-17-14 (INV-23): khoá mẫu trong yêu cầu, bình luận, lý do, tên máy → DB của trạm không chứa khoá đó', async () => {
  const s = await board();
  const secret = `ghp_${'a1B2'.repeat(9)}`;
  const text = `Dùng ${secret} nhé`;
  await create(s.an, 'sprint.open', { projectId: s.projectId, sprint: { ...sprint(), goal: text } });
  const cardId = await s.newCard({ title: text, request: text, criteria: [text] });
  await s.an.send('card.comment', { cardId, text });
  await s.an.send('card.move', { cardId, expectedRev: 1, to: 'ready' });
  const claimed = await s.an.send('card.claim', { cardId, expectedRev: 2 });
  const claimToken = claimed.ok ? claimed.claimToken : '';
  const progress = { cardId, claimToken, step: 'test', waitingApproval: false, branch: null, commit: null, checks: null, blocked: text };
  expect(await s.an.send('card.progress', progress)).toMatchObject({ ok: true });
  expect(await s.an.send('card.release', { cardId, claimToken, reason: text })).toMatchObject({ ok: true });
  const invite = createInvite(s.db, 'Chi', s.clock.now);
  expect((await s.an.post(STATION_PATHS.join, { code: 'code' in invite ? invite.code : '', deviceName: text })).status).toBe(200);
  const tables = s.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all<{ name: string }>();
  const stored = JSON.stringify(tables.map(({ name }) => s.db.prepare(`SELECT * FROM "${name}"`).all()));
  expect(stored).not.toContain(secret);
  expect(stored.match(/Dùng \[REDACTED\] nhé/g)?.length).toBeGreaterThanOrEqual(8);
});

it('AC-17-17: không có khoá hoặc khoá đã thu hồi → không đọc, không ghi được gì; máy đã thu hồi không còn trong danh sách', async () => {
  const s = await board();
  const cardId = await s.newCard();
  const paths = [STATION_PATHS.projects, STATION_PATHS.board(s.projectId), STATION_PATHS.cardLog(cardId)];
  const command = { commandId: newId(1), name: 'card.comment', input: { cardId, text: 'x' } };
  for (const path of paths) expect(errorCode((await callStation(s.port, { pinned: cert, path, headers: VERSION })).json), path).toBe('unauthorized');
  revokeDevice(s.db, s.binh.deviceId, s.clock.now);
  for (const path of paths) expect(errorCode((await s.binh.get(path)).json), path).toBe('revoked');
  expect(errorCode((await s.binh.post(STATION_PATHS.commands, command)).json)).toBe('revoked');
  expect(CardLogSchema.parse((await s.an.get(STATION_PATHS.cardLog(cardId))).json).comments).toEqual([]);
  const { members } = BoardSnapshotSchema.parse((await s.an.get(STATION_PATHS.board(s.projectId))).json);
  expect(members.map((m) => [m.name, m.devices.length])).toEqual([['An', 1], ['Bình', 0]]);
});

it('AC-17-17: bị thu hồi khi lệnh còn đang gửi dở → lệnh đó cũng không được làm', async () => {
  const s = await board();
  const options = { host: '127.0.0.1', port: s.port, path: STATION_PATHS.commands, method: 'POST', headers: s.binh.headers, ca: cert.certPem, agent: false, checkServerIdentity: () => undefined };
  const status = await new Promise((resolve, reject) => {
    const req = request(options, (res) => resolve(res.resume().statusCode)).on('error', reject);
    req.write(`{"commandId":"${newId(1)}","name":"project.create",`);
    setTimeout(() => {
      revokeDevice(s.db, s.binh.deviceId, s.clock.now);
      req.end(`"input":${JSON.stringify({ ...PROJECT, key: 'NEW' })}}`);
    }, 100);
  });
  expect(status).toBe(403);
  expect(s.db.prepare('SELECT key FROM projects').all()).toEqual([{ key: 'WS' }]);
});

it('thiếu khoá hoặc khoá đã thu hồi → trả lời ngay từ phần đầu của yêu cầu, không chờ thân', async () => {
  const s = await board();
  revokeDevice(s.db, s.binh.deviceId, s.clock.now);
  for (const [headers, status] of [[VERSION, 401], [s.binh.headers, 403]] as const) {
    const answered = await new Promise((resolve, reject) => {
      const options = { host: '127.0.0.1', port: s.port, path: STATION_PATHS.commands, method: 'POST', headers: { ...headers, 'content-length': '500000' }, ca: cert.certPem, agent: false, checkServerIdentity: () => undefined };
      const req = request(options, (res) => (resolve(res.resume().statusCode), req.destroy())).on('error', reject);
      req.flushHeaders();
    });
    expect(answered).toBe(status);
  }
});

it('mã lạ → `not_found`; lệnh sai dạng → `invalid_input`; đọc bảng cũng tính là máy còn nối', async () => {
  const s = await board();
  const none = 'Z'.repeat(26);
  for (const path of [STATION_PATHS.board(none), STATION_PATHS.cardLog(none), STATION_PATHS.board('x')]) {
    expect(errorCode((await s.an.get(path)).json), path).toBe('not_found');
  }
  for (const body of [null, {}, { commandId: newId(1), name: 'card.la', input: {} }, { commandId: newId(1), name: 'card.comment', input: { cardId: none } }]) {
    expect(await s.an.post(STATION_PATHS.commands, body)).toMatchObject({ status: 400, json: { error: { code: 'invalid_input' } } });
  }
  s.clock.now = 90_000;
  await s.binh.get(STATION_PATHS.projects);
  expect(listDevices(s.db).find((d) => d.id === s.binh.deviceId)?.lastSeenAt).toBe(90_000);
  expect(s.errors).toEqual([]);
});

it('bảng quá trần → bỏ thẻ đã xong từ lâu nhất trước; đủ 5 000 thẻ hoặc 200 project thì không tạo thêm', async () => {
  const s = await board();
  const cardId = await s.newCard({ title: 'Đang mở' });
  const fill = s.db.prepare(`INSERT INTO cards SELECT ? || printf('%06d', value), project_id, 10 + value, 'cũ', '', '[]', workflow, NULL, mode, NULL, 'done', NULL, value,
    NULL, NULL, '[]', 1, 1, 1000 + value FROM cards, (WITH RECURSIVE n(value) AS (SELECT 1 UNION ALL SELECT value + 1 FROM n WHERE value < 5000) SELECT value FROM n) WHERE id = ?`);
  fill.run('0'.repeat(20), cardId);
  s.db.prepare('UPDATE cards SET updated_at = 1 WHERE id = ?').run(cardId);
  const { cards } = BoardSnapshotSchema.parse((await s.an.get(STATION_PATHS.board(s.projectId))).json);
  expect(cards).toHaveLength(5000);
  expect(cards[0]?.card.title).toBe('Đang mở');
  expect(cards.at(-1)?.card.updatedAt).toBe(1002);

  const full = STATION_LIMITS.cards;
  s.db.prepare('DELETE FROM cards WHERE updated_at BETWEEN 1001 AND 1002').run();
  const add = () => s.an.send('card.create', { projectId: s.projectId, draft: draft({ assigneeId: null }) });
  expect(await add()).toMatchObject({ ok: true, card: { number: full + 11 } });
  const seq = lastSeq(s.db, s.projectId);
  expect(await add()).toEqual({ ok: false, error: { code: 'limit_reached' } });
  expect([countCards(s.db, s.projectId), lastSeq(s.db, s.projectId)]).toEqual([full, seq]);
  for (let i = 1; i < 200; i++) s.db.prepare("INSERT INTO projects VALUES (?, ?, 'x', NULL, 1)").run(String(i).padStart(26, '0'), `P${i}`);
  const input = { ...PROJECT, key: 'NEW' };
  expect(await s.an.post(STATION_PATHS.commands, { commandId: newId(1), name: 'project.create', input })).toEqual({ status: 409, json: { ok: false, error: { code: 'limit_reached' } } });
});
