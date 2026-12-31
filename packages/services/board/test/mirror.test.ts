// T-17-17: bản sao bảng để xem (F17 R24, R32).
import { kernelEnv } from '@aidev/kernel/testing';
import { MAX_REPLY } from '@aidev/service-station-link/testing';
import { expect, it, vi } from 'vitest';
import { createCache, SAVE_MS } from '../src/cache.ts';
import { EPOCH, ID, JOINED, KEY, LOCAL, board, card, engine, station } from './setup.ts';

async function setup(first = board([card(1)])) {
  const env = kernelEnv();
  const s = await station();
  s.board = first;
  const link = { id: ID as string | null };
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED }, KEY, env, {
    get: (id) => (id === LOCAL ? { remote: null, linkedId: link.id } : undefined), link: (_id, next) => ((link.id = next), true),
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
  await vi.waitFor(() => expect(t.changed()).toBe(before + 5), { timeout: 10_000 });
  const cards = t.env.published.flatMap((p) => p.events as { type: string; cardId?: string | null }[]).filter((x) => x.type === 'changed').map((x) => x.cardId);
  expect(cards.slice(-5)).toEqual([card(1).card.id, card(2).card.id, null, null, ID]);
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
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED }, KEY, env, { get: () => ({ remote: null, linkedId: ID }), link: () => true });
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
  await vi.waitFor(() => expect(t.s.streams.map((r) => r.destroyed)).toEqual([true, false]), { timeout: 10_000 });
  await unlink();
  await vi.waitFor(() => expect(t.s.streams.map((r) => r.destroyed)).toEqual([true, true]), { timeout: 10_000 });
  expect(await t.get()).toEqual({ board: null, local: [], syncedAt: null });
});

it('gỡ project khỏi app → ngừng nghe, xoá bản sao của riêng nó, kể cả khi đang tải dở; không gửi gì lên trạm', async () => {
  const t = await setup();
  const rows = () => t.env.db.prepare('SELECT project_id AS id FROM board_cache').all<{ id: string }>().map((r) => r.id);
  const remove = () => t.env.services.events.transact((emit) => emit({ type: 'project_removed', actor: 'user', payload: { projectId: LOCAL, name: 'web', path: 'C:/web' } }));
  t.env.db.prepare('INSERT INTO board_cache VALUES (?, ?, 5, ?, 1)').run(ID, EPOCH, '{}');
  await t.get();
  await t.listening();
  await vi.waitFor(() => expect(rows()).toEqual([ID, LOCAL]), { timeout: 2000 });
  remove();
  expect(rows()).toEqual([ID]);
  await vi.waitFor(() => expect(t.s.streams[0]?.destroyed).toBe(true), { timeout: 10_000 });
  const loading = t.get();
  remove();
  await loading;
  await new Promise((ok) => setTimeout(ok, SAVE_MS + 100));
  expect([rows(), t.s.paths().filter((p) => p === '/v1/commands')]).toEqual([[ID], []]);
});

it.each([['mới lưu → hiện ngay rồi tải bản mới', 1_699_999_990_000, 'Việc 1'], ['đã cũ → tải xong mới hiện', 1, 'Việc 2']])('có bản sao %s; trạm không còn project đó → bỏ bản sao', async (_, savedAt, seen) => {
  const t = await setup(board([card(2)]));
  t.env.db.prepare('INSERT INTO board_cache VALUES (?, ?, 5, ?, ?)').run(LOCAL, EPOCH, JSON.stringify(board([card(1)])), savedAt);
  expect(await t.titles()).toEqual([seen]);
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

it('bảng trạm trả sai dạng → báo lỗi, không hiện bảng trống; vẫn coi là đang nối, không tải lại liên tục', async () => {
  const t = await setup({ ...board([]), epoch: 'hỏng' });
  await expect(t.get()).rejects.toMatchObject({ error: { reason: 'station_reply' } });
  await new Promise((ok) => setTimeout(ok, 100));
  expect([(await t.env.call('board.status', {})).connection, t.loads()]).toEqual(['online', 1]);
  t.s.board = board([card(1)]);
  // Màn hình hỏi lại trước 1 phút: trả lỗi cũ, không tải cả bảng lần nữa.
  await expect(t.get()).rejects.toMatchObject({ error: { reason: 'station_reply' } });
  expect(t.loads()).toBe(1);
  t.env.setNow(1_700_000_060_000);
  expect(await t.titles()).toEqual(['Việc 1']);
});

it('bảng dài hơn mức app đọc → `board_too_large`; vẫn coi là đang nối', async () => {
  const t = await setup({ ...board([]), epoch: ' '.repeat(MAX_REPLY) });
  await expect(t.get()).rejects.toMatchObject({ error: { code: 'internal', reason: 'board_too_large' } });
  expect((await t.env.call('board.status', {})).connection).toBe('online');
});

it('trạm đẩy nhiều thay đổi liền nhau → màn hình thấy ngay, đĩa chỉ ghi một lần; tắt app thì ghi nốt', async () => {
  const t = await setup();
  await t.get();
  await t.listening();
  const stored = () => t.env.db.prepare('SELECT last_seq AS seq FROM board_cache').get<{ seq: number }>()?.seq;
  await vi.waitFor(() => expect(stored()).toBe(5), { timeout: 2000 });
  const prepare = vi.spyOn(t.env.db, 'prepare');
  for (let seq = 6; seq <= 205; seq++) t.s.push({ seq, change: { type: 'card', ...card(1, { title: `Sửa ${seq}` }) } });
  await t.until(['Sửa 205']);
  await vi.waitFor(() => expect(stored()).toBe(205), { timeout: 2000 });
  expect(prepare.mock.calls.filter(([sql]) => sql.includes('INSERT INTO board_cache')).length).toBeLessThanOrEqual(2);
  t.s.push({ seq: 206, change: { type: 'comment', cardId: ID } });
  await vi.waitFor(async () => expect((await t.get()).board?.seq).toBe(206), { timeout: 10_000 });
  t.e.stop();
  expect(stored()).toBe(206);
});

it('ngắt trạm khi còn bản chưa ghi → không ghi lại sau khi đã xoá', async () => {
  const t = await setup();
  await t.get();
  await t.env.call('board.leave', { confirmed: true });
  await new Promise((ok) => setTimeout(ok, SAVE_MS + 100));
  expect(t.env.db.prepare('SELECT * FROM board_cache').all()).toEqual([]);
});

it('không có bản sao để áp thay đổi → báo lỗi, để bên nghe tải lại cả bảng; ghi đĩa hỏng → vẫn xem được', () => {
  const { db } = kernelEnv();
  const cache = createCache({ db, now: () => 1 });
  db.exec('CREATE TABLE board_cache (project_id TEXT PRIMARY KEY, epoch TEXT, last_seq INTEGER, board_json TEXT, fetched_at INTEGER)');
  const change = { seq: 6, change: { type: 'comment' as const, cardId: ID } };
  expect(() => cache.apply(LOCAL, ID, change)).toThrow();
  cache.save(LOCAL, board([]));
  db.exec('ALTER TABLE board_cache RENAME TO tam');
  cache.flush();
  db.exec('ALTER TABLE tam RENAME TO board_cache');
  cache.apply(LOCAL, ID, change);
  cache.flush();
  expect(createCache({ db, now: () => 2 }).read(LOCAL, EPOCH)).toBeNull();
  expect([cache.read(LOCAL, ID)?.seq, createCache({ db, now: () => 2 }).read(LOCAL, ID)?.seq]).toEqual([6, 6]);
  db.exec('DELETE FROM board_cache');
  cache.flush();
  expect(db.prepare('SELECT * FROM board_cache').all()).toEqual([]);
});

it('đang có bản sao mà bảng mới sai dạng → vẫn xem bản cũ, chờ lâu dần mới tự tải lại', async () => {
  const t = await setup({ ...board([]), epoch: 'hỏng' });
  t.env.db.prepare('INSERT INTO board_cache VALUES (?, ?, 5, ?, 1)').run(LOCAL, EPOCH, JSON.stringify(board([card(1)])));
  let clock = 1_700_000_000_000;
  /** Bắt đầu một thẻ không có: lệnh này đợi xong lượt tải đang chạy, còn trong giờ chờ thì không gọi trạm. Trạm nhận được lượt tải chưa có nghĩa là app đã biết nó hỏng. */
  const settled = () => t.env.callError('board.card.start', { projectId: LOCAL, cardId: ID, expectedRev: 1 });
  const loadsAfter = async (ms: number) => {
    t.env.setNow((clock += ms));
    expect(await t.titles()).toEqual(['Việc 1']);
    await settled();
    return t.loads();
  };
  expect([await loadsAfter(0), await loadsAfter(59_000), await loadsAfter(1000), await loadsAfter(60_000), await loadsAfter(60_000)]).toEqual([1, 1, 2, 2, 3]);
  // Kết nối mới, hoặc đã tải được một lần: chờ lại từ đầu.
  await t.env.call('board.confirmCert', { address: t.s.address, fingerprint: t.s.cert.fingerprint });
  await vi.waitFor(() => expect(t.loads()).toBe(4), { timeout: 10_000 });
  await settled();
  t.s.board = board([card(1)]);
  // Lượt này tải được, app nghe luôn. Chưa nghe mà gọi `settled` thì app tải thêm một lượt để giữ thẻ.
  t.env.setNow((clock += 60_000));
  await t.titles();
  await t.listening();
  expect(t.loads()).toBe(5);
  t.s.board = { ...board([]), epoch: 'hỏng' };
  t.s.streams.splice(0).forEach((r) => r.end());
  await vi.waitFor(() => expect(t.loads()).toBe(6), { timeout: 4000 });
  await settled();
  expect(await loadsAfter(60_000)).toBe(7);
});

it('giờ cập nhật theo từng bảng: đang nghe mà hỏi trạm được thì vẫn mới; mất mạng thì đứng lại; chưa ghép thì null', async () => {
  const s = await station();
  s.board = board([]);
  const env = kernelEnv();
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED }, KEY, env, { get: (id) => ({ remote: null, linkedId: id === EPOCH ? null : ID }), link: () => true });
  await e.until('online');
  const at = async (projectId: string) => (await env.call('board.get', { projectId })).syncedAt;
  const stored = () => env.db.prepare('SELECT fetched_at AS at FROM board_cache WHERE project_id = ?').get<{ at: number }>(LOCAL)?.at;
  const [T, listening] = [1_700_000_000_000, (n: number) => vi.waitFor(() => expect(s.streams).toHaveLength(n), { timeout: 4000 })];
  expect([await at(LOCAL), await at(EPOCH)]).toEqual([T, null]);
  await listening(1);
  await vi.waitFor(() => expect(stored()).toBe(T), { timeout: 2000 });
  env.setNow(T + 5000);
  expect([await at(ID), await at(LOCAL)]).toEqual([T + 5000, T]);
  await listening(2);
  // Luồng của bảng kia đóng → app hỏi lại trạm; bảng này vẫn đang nghe.
  s.streams[1]?.end();
  await vi.waitFor(async () => expect([await at(LOCAL), stored()]).toEqual([T + 5000, T + 5000]), { timeout: 4000 });
  await s.close();
  await e.until('offline');
  env.setNow(T + 9000);
  expect(await at(LOCAL)).toBe(T + 5000);
});
