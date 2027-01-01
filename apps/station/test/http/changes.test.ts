// AC-17-10, AC-17-17, AC-17-28 (phần trạm), F17 R24, R26, R32: đẩy thay đổi cho app đang nghe, qua HTTPS thật.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { request } from 'node:https';
import { PassThrough } from 'node:stream';
import { STATION_NOTE_PATHS, STATION_NOTES_LINE, STATION_PATHS, StationChangeSchema, StationNoteReplySchema, SprintNotesSchema, type StationChange } from '@aidev/contracts';
import { createInvite, joinStation, readEpoch, revokeDevice } from '@aidev/station-board';
import { appendChange, draft, newId, sprint } from '@aidev/station-board/testing';
import { expect, it } from 'vitest';
import { STREAM_LIMITS } from '../../src/http/change-streams.ts';
import { errorCode } from './client.ts';
import { type Device, cert, create, live } from './live.ts';

const MINUTE = 60_000;

async function board() {
  const s = await live();
  const [an, binh] = [s.device('An'), s.device('Bình')];
  const projectId = await create(an, 'project.create', { key: 'WS', name: 'web-shop', repoUrl: null });
  const epoch = readEpoch(s.db);
  /** Nghe như app: gom thay đổi, đếm nhịp, biết lúc bị đóng. */
  const listen = async (device: Device, after: number, project = projectId) => {
    const heard = { changes: [] as StationChange[], beats: 0, notes: 0, closed: false };
    const options = { host: '127.0.0.1', port: s.port, path: STATION_PATHS.changes(project, epoch, after), headers: device.headers, ca: cert.certPem, agent: false, checkServerIdentity: () => undefined };
    let rest = '';
    const req = await new Promise<ReturnType<typeof request>>((resolve, reject) => {
      const r = request(options, (res) => {
        res.setEncoding('utf8').on('data', (chunk: string) => {
          const lines = (rest + chunk).split('\n');
          rest = lines.pop() ?? '';
          for (const line of lines) {
            if (line.startsWith(':')) heard.beats += 1;
            if (line === STATION_NOTES_LINE) heard.notes += 1;
            if (line.startsWith('data:')) heard.changes.push(StationChangeSchema.parse(JSON.parse(line.slice(5))));
          }
        }).on('close', () => (heard.closed = true)).on('error', () => undefined);
        resolve(r);
      }).on('error', reject);
      r.end();
    });
    return { heard, req, stop: () => req.destroy(), types: () => heard.changes.map((c) => c.change.type) };
  };
  const newCard = () => create(an, 'card.create', { projectId, draft: draft({ assigneeId: an.member.id }) });
  /** Thẻ An đang giữ. */
  const doing = async () => {
    await create(an, 'sprint.open', { projectId, sprint: sprint() });
    const cardId = await newCard();
    await an.send('card.move', { cardId, expectedRev: 1, to: 'ready' });
    await an.send('card.claim', { cardId, expectedRev: 2 });
    return cardId;
  };
  const seq = () => s.db.prepare('SELECT MAX(seq) AS n FROM changes WHERE project_id = ?').get<{ n: number }>(projectId)?.n ?? 0;
  return { ...s, an, binh, projectId, epoch, listen, newCard, doing, seq };
}

it('lệnh của một máy → máy khác nhận ngay bản mới của thẻ, sprint, bình luận và thành viên', async () => {
  const s = await board();
  const app = await s.listen(s.binh, s.seq());
  await create(s.an, 'sprint.open', { projectId: s.projectId, sprint: sprint() });
  const cardId = await s.newCard();
  const comment = await s.an.send('card.comment', { cardId, text: 'Xem giúp' });
  const invite = createInvite(s.db, 'Chi', s.clock.now);
  await s.binh.post(STATION_PATHS.join, { code: 'code' in invite ? invite.code : '', deviceName: 'Máy Chi' });
  await expect.poll(app.types).toEqual(['sprint', 'card', 'comment', 'members']);
  expect(app.heard.changes[1]?.change).toMatchObject({ type: 'card', card: { id: cardId, rev: 1 }, claim: null });
  expect(app.heard.changes[2]).toEqual({ seq: comment.ok ? comment.seq : -1, change: { type: 'comment', cardId } });
  expect(app.heard.changes[3]?.change).toMatchObject({ members: [{ name: 'An' }, { name: 'Bình' }, { name: 'Chi', devices: [{ name: 'Máy Chi' }] }] });
});

it('AC-17-10: mất nối rồi nối lại từ số cuối → nhận đủ phần đã lỡ, mỗi thẻ một lần với bản mới nhất, không lặp phần đã nhận', async () => {
  const s = await board();
  const first = await s.listen(s.binh, s.seq());
  const [a, b] = [await s.newCard(), await s.newCard()];
  await expect.poll(() => first.heard.changes.length).toBe(2);
  first.stop();
  for (const [expectedRev, title] of [[1, 'Bản 2'], [2, 'Bản 3']]) {
    await s.an.send('card.update', { cardId: a, expectedRev, draft: draft({ title: title as string, assigneeId: s.an.member.id }) });
  }
  const again = await s.listen(s.binh, first.heard.changes[1]?.seq ?? 0);
  await expect.poll(() => again.heard.changes.length).toBe(1);
  expect(again.heard.changes[0]).toMatchObject({ seq: s.seq(), change: { card: { id: a, title: 'Bản 3', rev: 3 } } });
  expect(first.heard.changes.map((c) => c.change.type === 'card' && c.change.card.id)).toEqual([a, b]);
});

it('AC-17-28: máy giữ thẻ mất liên lạc hay nối lại → app khác nhận được dù không có lệnh nào; mỗi lần chỉ báo một lần', async () => {
  const s = await board();
  const cardId = await s.doing();
  const app = await s.listen(s.binh, s.seq());
  const lost = () => app.heard.changes.map((c) => c.change.type === 'card' && c.change.claim?.lost);
  s.clock.now += 30 * MINUTE;
  s.streams.beat();
  s.clock.now += 1;
  s.streams.beat();
  s.streams.beat();
  await expect.poll(lost).toEqual([true]);
  await s.an.get(STATION_PATHS.projects);
  s.streams.beat();
  s.streams.beat();
  await expect.poll(lost).toEqual([true, false]);
  const rows = s.db.prepare("SELECT action, device_id AS device FROM changes WHERE card_id = ? AND action IN ('card.lost', 'card.found')").all(cardId);
  expect(rows).toEqual([{ action: 'card.lost', device: s.an.deviceId }, { action: 'card.found', device: s.an.deviceId }]);
});

it('thẻ đã sang "Chờ review" → máy tắt bao lâu cũng không báo mất liên lạc', async () => {
  const s = await board();
  const cardId = await s.doing();
  s.db.prepare("UPDATE cards SET state = 'review' WHERE id = ?").run(cardId);
  const before = s.seq();
  s.clock.now += 31 * MINUTE;
  s.streams.beat();
  expect(s.seq()).toBe(before);
});

it('R26: máy giữ thẻ chỉ cần còn nghe là chưa mất liên lạc; đóng app thì tính từ nhịp cuối', async () => {
  const s = await board();
  await s.doing();
  const app = await s.listen(s.an, s.seq());
  const lostRows = () => s.db.prepare("SELECT COUNT(*) AS n FROM changes WHERE action = 'card.lost'").get<{ n: number }>()?.n;
  for (let i = 0; i < 3; i++) {
    s.clock.now += 20 * MINUTE;
    s.streams.beat();
  }
  await expect.poll(() => app.heard.beats).toBe(4);
  expect(lostRows()).toBe(0);
  app.stop();
  await expect.poll(() => app.heard.closed).toBe(true);
  await expect.poll(() => {
    s.clock.now += 31 * MINUTE;
    s.streams.beat();
    return lostRows();
  }).toBe(1);
});

it('AC-17-17: máy bị thu hồi khi đang nghe → bị ngắt, không nhận thay đổi nào sau đó; máy khác vẫn nghe tiếp', async () => {
  const s = await board();
  const [gone, stays] = [await s.listen(s.binh, s.seq()), await s.listen(s.an, s.seq())];
  revokeDevice(s.db, s.binh.deviceId, s.clock.now);
  await s.newCard();
  await expect.poll(() => gone.heard.closed).toBe(true);
  expect(gone.heard.changes).toEqual([]);
  await expect.poll(stays.types).toEqual(['members', 'card']);
});

/** Nhiều thẻ nặng, tổng hơn 16 MB: bộ đệm mạng không chứa hết một lần. */
async function heavy(count = 500) {
  const s = await board();
  const cardId = await s.newCard();
  const last = s.seq();
  const criteria = JSON.stringify(Array.from({ length: 20 }, () => 'x'.repeat(990)));
  s.db.tx(() => {
    for (let n = 1; n <= count; n++) {
      const id = String(n).padStart(26, '0');
      s.db.prepare(`INSERT INTO cards SELECT ?, project_id, 10 + ?, title, ?, ?, workflow, size, mode, assignee_id, state, sprint_id, position,
        blocked_reason, pr_url, rework_json, rev, created_at, updated_at FROM cards WHERE id = ?`).run(id, n, 'y'.repeat(19_000), criteria, cardId);
      appendChange(s.db, { memberId: s.an.member.id, deviceId: s.an.deviceId }, 1, { kind: 'card', projectId: s.projectId, cardId: id, action: 'card.create' });
    }
  });
  return { ...s, last };
}

it('phần đã lỡ lớn hơn 16 MB → vẫn tới đủ trong một lần nối, đúng thứ tự; thay đổi xảy ra giữa chừng cũng tới', async () => {
  const s = await heavy();
  const app = await s.listen(s.binh, s.last);
  await s.newCard();
  await expect.poll(() => app.heard.changes.length, { timeout: 20_000 }).toBe(501);
  const seqs = app.heard.changes.map((c) => c.seq);
  expect(seqs).toEqual([...new Set(seqs)].sort((a, b) => a - b));
  expect(seqs.at(-1)).toBe(s.seq());
  expect(app.heard.closed).toBe(false);
}, 30_000);

it('app ngừng đọc → trạm chờ, quá 60 giây thì cắt', async () => {
  const s = await heavy();
  const app = await s.listen(s.binh, s.last);
  app.req.socket?.pause();
  const open = () => new Promise<number>((resolve, reject) => s.server.getConnections((e, n) => (e ? reject(e) : resolve(n))));
  // Chờ trạm gửi tới mức không gửi thêm được.
  await new Promise((r) => setTimeout(r, 500));
  s.clock.now += 60_000;
  s.streams.beat();
  expect(await open()).toBeGreaterThan(0);
  s.clock.now += 1;
  s.streams.beat();
  await expect.poll(open).toBe(0);
  expect(s.errors).toEqual([]);
}, 30_000);

it('một máy nghe được nhiều project tới giới hạn, quá thì bị từ chối; máy khác không bị ảnh hưởng', async () => {
  const s = await board();
  const projects = [s.projectId];
  for (let n = 1; n <= STREAM_LIMITS.device; n++) projects.push(await create(s.an, 'project.create', { key: `P${n}`, name: 'x', repoUrl: null }));
  const extra = projects.pop() as string;
  const apps = await Promise.all(projects.map((id) => s.listen(s.binh, 0, id)));
  const refused = await s.binh.get(STATION_PATHS.changes(extra, s.epoch, 0));
  expect([refused.status, errorCode(refused.json)]).toEqual([429, 'too_many_attempts']);
  const other = await s.listen(s.an, 0, extra);
  apps[0]?.stop();
  await expect.poll(async () => {
    const app = await s.listen(s.binh, 0, extra);
    await expect.poll(() => app.heard.beats + Number(app.heard.closed), { timeout: 1000 }).toBeGreaterThan(0);
    return app.heard.beats;
  }).toBe(1);
  expect([other, ...apps.slice(1)].map((a) => a.heard.closed)).toEqual(Array.from({ length: STREAM_LIMITS.device }, () => false));
});

it('nối lại cùng project trong khi luồng cũ còn treo → luồng mới thay luồng cũ, không tính hai lần', async () => {
  const s = await board();
  const old = await s.listen(s.binh, s.seq());
  for (let n = 0; n < STREAM_LIMITS.device; n++) await s.listen(s.binh, s.seq());
  const app = await s.listen(s.binh, s.seq());
  await expect.poll(() => old.heard.closed).toBe(true);
  await s.newCard();
  await expect.poll(app.types).toEqual(['card']);
  expect(old.heard.changes).toEqual([]);
});

it('cả trạm có trần số luồng; một luồng đóng thì nhận thêm được', async () => {
  const s = await board();
  const open = (deviceId: string) => {
    const res = Object.assign(new PassThrough(), { writeHead: () => undefined }) as unknown as ServerResponse;
    s.streams.open({ req: { headers: s.an.headers, socket: { setKeepAlive: () => undefined } } as unknown as IncomingMessage, res, projectId: s.projectId, deviceId, after: s.seq() });
    return res;
  };
  const opened = Array.from({ length: STREAM_LIMITS.station }, (_, n) => open(`máy ${n}`));
  expect(() => open('máy mới')).toThrow('too_many_attempts');
  opened[0]?.destroy();
  await expect.poll(() => {
    try {
      return open('máy mới') !== undefined;
    } catch {
      return false;
    }
  }).toBe(true);
});

it('thay đổi do dòng lệnh ghi → tới app ở nhịp kế tiếp', async () => {
  const s = await board();
  const app = await s.listen(s.binh, s.seq());
  const invite = createInvite(s.db, 'Chi', s.clock.now);
  joinStation(s.db, { code: 'code' in invite ? invite.code : '', deviceName: 'x' }, s.clock.now);
  s.streams.beat();
  await expect.poll(app.types).toEqual(['members']);
});

it('R32: đợt dữ liệu khác, hoặc số lớn hơn số cuối của trạm → `epoch_changed`; project lạ, số sai dạng → từ chối', async () => {
  const s = await board();
  const none = 'Z'.repeat(26);
  const code = async (path: string) => errorCode((await s.an.get(path)).json);
  expect(await code(STATION_PATHS.changes(s.projectId, none, 0))).toBe('epoch_changed');
  expect(await code(STATION_PATHS.changes(s.projectId, s.epoch, s.seq() + 1))).toBe('epoch_changed');
  expect(await code(STATION_PATHS.changes(none, s.epoch, 0))).toBe('not_found');
  for (const after of [-1, 0.5, Number.NaN]) expect(await code(STATION_PATHS.changes(s.projectId, s.epoch, after)), String(after)).toBe('invalid_input');
  expect(s.errors).toEqual([]);
});

it('T-17-99: ghi nhớ đi đường riêng: máy khác được báo tải lại, không có dòng thay đổi nào; quá 30 ngày thì nhịp của trạm tự xoá', async () => {
  const s = await board();
  const sprintId = await create(s.an, 'sprint.open', { projectId: s.projectId, sprint: sprint() });
  const [app, seq] = [await s.listen(s.binh, s.seq()), s.seq()];
  const note = (over: object = {}) => ({
    commandId: newId(1), name: 'note.add',
    input: { noteId: newId(1), sprintId, cardId: null, origin: 'user', stop: null, commit: null, prUrl: null, content: { outcome: 'success', title: 'Viết test trước', what: '', why: '', next: '', paths: [], tags: [] }, ...over },
  });
  const sent = await s.an.post(STATION_NOTE_PATHS.commands, note());
  expect([sent.status, StationNoteReplySchema.parse(sent.json).ok]).toEqual([200, true]);
  await expect.poll(() => app.heard.notes).toBe(1);
  const refused = await s.an.post(STATION_NOTE_PATHS.commands, note({ sprintId: newId(1) }));
  expect([refused.status, StationNoteReplySchema.parse(refused.json)]).toEqual([200, { ok: false, error: { code: 'not_found' }, notes: [] }]);
  const list = async () => SprintNotesSchema.parse((await s.binh.get(STATION_NOTE_PATHS.sprint(sprintId))).json).notes;
  const id = (await list())[0]?.id ?? '';
  expect((await s.binh.get(STATION_NOTE_PATHS.log(id))).json).toMatchObject([{ action: 'note.add', memberId: s.an.member.id }]);
  expect([app.heard.changes, app.heard.notes, s.seq()]).toEqual([[], 1, seq]);
  const stranger = await s.an.get(STATION_NOTE_PATHS.sprint(newId(1)));
  expect([stranger.status, errorCode(stranger.json)]).toEqual([404, 'not_found']);

  await s.an.send('sprint.close', { sprintId, toBacklog: [], toNext: [], next: null });
  s.clock.now += 31 * 24 * 60 * MINUTE;
  s.streams.beat();
  expect(await list()).toEqual([]);
  revokeDevice(s.db, s.binh.deviceId, s.clock.now);
  expect(errorCode((await s.binh.get(STATION_NOTE_PATHS.sprint(sprintId))).json)).toBe('revoked');
  expect(errorCode((await s.binh.post(STATION_NOTE_PATHS.commands, note())).json)).toBe('revoked');
  expect(s.errors).toEqual([]);
});
