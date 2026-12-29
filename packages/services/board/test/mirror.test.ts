// T-17-17: bản sao bảng để xem (F17 R24, R32).
import { kernelEnv } from '@aidev/kernel/testing';
import { expect, it, vi } from 'vitest';
import { EPOCH, ID, JOINED, KEY, LOCAL, board, card, engine, station } from './setup.ts';

async function setup(first = board([card(1)])) {
  const env = kernelEnv();
  const s = await station();
  s.board = first;
  const link = { id: ID as string | null };
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED }, KEY, env, {
    get: (id) => (id === LOCAL ? { remote: null, linkedId: link.id } : undefined), link: (_id, next) => void (link.id = next),
  });
  await e.until('online');
  const get = () => env.call('board.get', { projectId: LOCAL });
  const titles = async () => (await get()).board?.cards.map((c) => c.card.title);
  const until = (want: string[] | undefined) => vi.waitFor(async () => expect(await titles()).toEqual(want), { timeout: 4000 });
  const listening = (n = 1) => vi.waitFor(() => expect(s.streams).toHaveLength(n), { timeout: 4000 });
  const nowListening = () => s.paths().filter((p) => p.includes('/changes')).at(-1);
  const loads = () => s.paths().filter((p) => p.endsWith('/board')).length;
  const changed = () => env.published.flatMap((p) => p.events).filter((x) => (x as { type: string }).type === 'changed').length;
  return { s, e, env, link, get, titles, until, listening, nowListening, loads, changed };
}

it('mở bảng → tải một lần rồi áp từng thay đổi trạm đẩy xuống, mỗi thay đổi báo màn hình một lần', async () => {
  const t = await setup();
  expect(await t.titles()).toEqual(['Việc 1']);
  await t.listening();
  expect(t.nowListening()).toBe(`/v1/projects/${ID}/changes?epoch=${EPOCH}&after=5`);
  const before = t.changed();
  t.s.push({ seq: 6, change: { type: 'card', ...card(1, { title: 'Sửa', rev: 2 }) } });
  t.s.push({ seq: 7, change: { type: 'card', ...card(2) } });
  t.s.push({ seq: 8, change: { type: 'sprint', sprint: { id: ID, projectId: ID, name: 'S1', goal: '', startsOn: '2027-01-01', endsOn: '2027-01-14', state: 'open' } } });
  t.s.push({ seq: 9, change: { type: 'members', members: [{ id: ID, name: 'An', devices: [] }] } });
  t.s.push({ seq: 10, change: { type: 'comment', cardId: ID } });
  await vi.waitFor(() => expect(t.changed()).toBe(before + 5));
  expect((await t.get()).board).toMatchObject({ seq: 10, sprints: [{ name: 'S1' }], members: [{ name: 'An' }] });
  expect([await t.titles(), t.loads()]).toEqual([['Sửa', 'Việc 2'], 1]);
});

it('R24: mất mạng → vẫn xem được bản cuối và giờ cập nhật; nối lại → nghe tiếp từ thay đổi cuối', async () => {
  const t = await setup();
  await t.get();
  await t.listening();
  await t.s.close();
  await t.e.until('offline');
  expect(await t.titles()).toEqual(['Việc 1']);
  const found = { projectId: LOCAL, cardId: card(1).card.id };
  expect(await t.env.call('board.card', found)).toMatchObject({ card: { title: 'Việc 1' }, log: null });
  expect((await t.env.call('board.status', {})).syncedAt).toBeGreaterThan(0);
  const back = await station(t.s.cert, t.s.port);
  back.board = t.s.board;
  await vi.waitFor(async () => expect((await t.env.call('board.status', {})).connection).toBe('online'), { timeout: 5000 });
  await vi.waitFor(() => expect(back.streams).toHaveLength(1), { timeout: 4000 });
  back.push({ seq: 6, change: { type: 'card', ...card(2) } });
  await t.until(['Việc 1', 'Việc 2']);
  expect(back.paths().filter((p) => p.endsWith('/board'))).toEqual([]);
  expect((await t.env.call('board.card', found)).log).toEqual({ comments: [], history: [] });
});

it('R24: mở app lúc trạm tắt → bản sao từ lần trước vẫn xem được, kèm giờ cập nhật của nó', async () => {
  const s = await station();
  await s.close();
  const env = kernelEnv();
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED }, KEY, env, { get: () => ({ remote: null, linkedId: ID }) });
  env.db.prepare('INSERT INTO board_cache VALUES (?, ?, 5, ?, 1234)').run(LOCAL, EPOCH, JSON.stringify(board([card(1)])));
  await e.until('offline');
  expect((await env.call('board.get', { projectId: LOCAL })).board?.cards).toHaveLength(1);
  expect((await env.call('board.status', {})).syncedAt).toBe(1234);
  const back = await station(s.cert, s.port);
  back.board = board([], { seq: 8 });
  // Không gọi `board.get` lần nào nữa.
  await vi.waitFor(() => expect(env.db.prepare('SELECT last_seq AS seq FROM board_cache').get()).toEqual({ seq: 8 }), { timeout: 5000 });
});

it('R32: trạm khôi phục bản sao lưu → bỏ bản cũ, tải lại cả bảng', async () => {
  const t = await setup();
  await t.get();
  await t.listening();
  t.s.board = board([card(9)], { epoch: ID, seq: 2 });
  t.s.streams.splice(0).forEach((r) => r.end());
  await t.until(['Việc 9']);
  await t.listening();
  expect(t.nowListening()).toBe(`/v1/projects/${ID}/changes?epoch=${ID}&after=2`);
});

it('bỏ ghép → ngừng nghe và bỏ bản sao, kể cả khi đang tải dở; ghép project khác → bảng của project đó', async () => {
  const t = await setup();
  const unlink = () => t.env.call('board.linkProject', { projectId: LOCAL, target: null });
  const loading = t.get();
  await unlink();
  expect([(await loading).board, t.env.db.prepare('SELECT * FROM board_cache').all()]).toEqual([null, []]);
  t.link.id = ID;
  await t.get();
  await t.listening();
  t.link.id = EPOCH;
  t.s.board = board([card(9)], { project: { id: EPOCH, key: 'AB', name: 'khac', repoUrl: null } });
  expect(await t.titles()).toEqual(['Việc 9']);
  await t.listening(2);
  await vi.waitFor(() => expect(t.s.streams.map((r) => r.destroyed)).toEqual([true, false]));
  await unlink();
  await vi.waitFor(() => expect(t.s.streams.map((r) => r.destroyed)).toEqual([true, true]));
  expect(await t.get()).toEqual({ board: null, local: [] });
});

it('có bản sao thì hiện ngay rồi tải bản mới; trạm không còn project đó → bỏ bản sao', async () => {
  const t = await setup(board([card(2)]));
  t.env.db.prepare('INSERT INTO board_cache VALUES (?, ?, 5, ?, 1)').run(LOCAL, EPOCH, JSON.stringify(board([card(1)])));
  expect(await t.titles()).toEqual(['Việc 1']);
  await t.listening();
  expect(await t.titles()).toEqual(['Việc 2']);
  t.s.board = null;
  t.s.streams.splice(0).forEach((r) => r.end());
  await t.until(undefined);
});

it('đổi kết nối (xác nhận lại chứng chỉ) → chỉ một luồng nghe trên kết nối mới', async () => {
  const t = await setup();
  await t.get();
  await t.listening();
  await t.env.call('board.confirmCert', { address: t.s.address, fingerprint: t.s.cert.fingerprint });
  await t.listening(2);
  await new Promise((ok) => setTimeout(ok, 1300));
  expect([t.loads(), t.s.streams.map((r) => r.destroyed)]).toEqual([2, [true, false]]);
});

it('thẻ có session trên máy này → lấy session của lần làm mới nhất; thẻ không có trên bảng → not_found', async () => {
  const t = await setup(board([card(1), card(2)]));
  const add = t.env.db.prepare('INSERT INTO board_link (claim_token, session_id, project_id, card_id, attempt) VALUES (?, ?, ?, ?, ?)');
  add.run('b', EPOCH, LOCAL, card(1).card.id, 2);
  add.run('a', 'cu', LOCAL, card(1).card.id, 1);
  expect((await t.get()).local.map((l) => l.sessionId)).toEqual([EPOCH, null]);
  expect(await t.env.callError('board.card', { projectId: LOCAL, cardId: ID })).toMatchObject({ code: 'not_found', reason: 'card_not_found' });
});

it('bảng trạm trả quá lớn hoặc sai dạng → báo lỗi, không hiện bảng trống; vẫn coi là đang nối, không tải lại liên tục', async () => {
  const t = await setup({ ...board([]), epoch: 'hỏng' });
  await expect(t.get()).rejects.toMatchObject({ error: { reason: 'station_reply' } });
  await new Promise((ok) => setTimeout(ok, 100));
  expect([(await t.env.call('board.status', {})).connection, t.loads()]).toEqual(['online', 1]);
  t.s.board = board([card(1)]);
  expect(await t.titles()).toEqual(['Việc 1']);
});
