// T-17-56: máy ghép nhiều project hơn số luồng trạm cho một máy (F17 R24; AC-17-39): trạm giả từ chối luồng thứ 9 như trạm thật.
import { kernelEnv } from '@aidev/kernel/testing';
import { HELLO, fakeStation, json } from '@aidev/service-station-link/testing';
import { createConnection } from '@aidev/service-station-link';
import { afterEach, expect, it, vi } from 'vitest';
import { createCache } from '../src/cache.ts';
import { CHECK_MS, createMirror } from '../src/mirror.ts';
import type { BoardDeps } from '../src/ports.ts';
import { LISTEN_MAX } from '../src/watches.ts';
import { JOINED, KEY, board, card, engine } from './setup.ts';

const T0 = 1_700_000_000_000;
const id = (kind: 'L' | 'T', n: number) => `01J000000000000000000${kind === 'L' ? '1' : '2'}000${n.toString(36).toUpperCase()}`.slice(0, 26).padEnd(26, '0');
const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const c of closers.splice(0)) await c();
});

/** `max`: số luồng trạm còn cho. Mỗi project có một thẻ, tên thẻ đổi theo `title`. */
async function setup(count: number, max = LISTEN_MAX) {
  const titles = new Map<number, string | null>(Array.from({ length: count }, (_, i) => [i + 1, 'cũ']));
  const open = new Map<number, { write(text: string): unknown; destroy(): unknown }>();
  const refused: number[] = [];
  /** Bảng mà trạm trả sai dạng. */
  const broken = new Set<number>();
  const numberOf = (path: string) => [...titles.keys()].find((n) => path.includes(id('T', n))) ?? 0;
  const s = await fakeStation((r, res) => {
    if (r.path === '/v1/hello') return json(res, HELLO);
    const n = numberOf(r.path);
    if (r.path.endsWith('/board')) {
      if (broken.has(n)) return json(res, { hong: true });
      const title = titles.get(n);
      if (title === null) return json(res, { ok: false, error: { code: 'not_found' } }, 404);
      return json(res, board([card(1, { title: title ?? '' })], { project: { id: id('T', n), key: 'WS', name: 'web', repoUrl: null } }));
    }
    if (r.path.includes('/changes')) {
      if (open.size >= max) return void refused.push(n), json(res, { ok: false, error: { code: 'too_many_attempts' } }, 429);
      open.set(n, res.writeHead(200));
      res.write(':\n\n');
      return void res.on('close', () => open.delete(n));
    }
    json(res, []);
  });
  closers.push(s.close);
  const env = kernelEnv();
  env.setNow(T0);
  const numbers = [...titles.keys()];
  const projects = { get: (local: string) => ({ remote: null, linkedId: numbers.filter((n) => id('L', n) === local).map((n) => id('T', n))[0] ?? null }), link: () => true };
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED }, KEY, env, projects);
  await e.until('online');
  const get = (n: number, opened?: boolean) => env.call('board.get', { projectId: id('L', n), ...(opened !== undefined && { opened }) });
  const title = async (n: number) => (await get(n)).board?.cards[0]?.card.title;
  const loads = (n: number) => s.paths().filter((p) => p.endsWith('/board') && numberOf(p) === n).length;
  /** Mở lần lượt; mỗi bảng mở xong là được nghe, trừ khi trạm từ chối. */
  const openAll = async (list = numbers) => {
    for (const n of list) {
      const before = refused.length;
      await get(n);
      // Màn hình hỏi lại vì có tin `changed`.
      await get(n);
      await vi.waitFor(() => expect(open.has(n) || refused.length > before).toBe(true), { timeout: 3000 });
    }
  };
  const asked = () => s.paths().filter((p) => p === '/v1/projects').length;
  /** Đồng hồ của app chạy tới `at` giây, và tới nhịp xem lại các bảng đang xem. */
  const tick = async (at: number) => {
    env.setNow(T0 + at * 1000);
    vi.advanceTimersByTime(CHECK_MS);
    await new Promise((ok) => setTimeout(ok, 200));
  };
  /** Cổng của máy tự lấy thẻ chưa có lệnh nào gọi tới, nên test gọi thẳng. */
  const mirror = () => {
    const now = () => env.services.now();
    const deps = { settings: { get: e.settings }, key: { current: () => KEY }, projects } as unknown as BoardDeps;
    const connection = createConnection({ ...deps, now, onChange: () => undefined, onRevoked: () => Promise.resolve(), onDrop: () => undefined, onPolled: () => undefined });
    closers.unshift(() => Promise.resolve(connection.close()));
    return Object.assign(createMirror(createCache(env.services), deps, connection, { now, changed: () => undefined, notes: () => undefined }), { ask: () => connection.check(), connection: () => connection.view().connection, calls: vi.spyOn(connection, 'use') });
  };
  const changes = (n: number) => env.published.flatMap((p) => p.events as { type: string; projectId?: string }[]).filter((x) => x.type === 'changed' && x.projectId === id('L', n)).length;
  return { s, e, env, broken, mirror, asked, changes, titles, open, refused, get, title, loads, openAll, tick, listening: () => [...open.keys()].sort((a, b) => a - b) };
}

it('AC-17-39: project thứ 9: vẫn chỉ 8 luồng, bảng lâu nhất chưa mở lại nhường chỗ; mở lại nó thì thấy bản mới', async () => {
  const t = await setup(9);
  await t.openAll();
  expect([t.listening(), t.refused]).toEqual([[2, 3, 4, 5, 6, 7, 8, 9], []]);
  t.titles.set(1, 'mới');
  t.env.setNow(T0 + 60_000);
  expect(await t.title(1)).toBe('mới');
  await vi.waitFor(() => expect(t.listening()).toEqual([1, 3, 4, 5, 6, 7, 8, 9]), { timeout: 10_000 });
  expect(t.refused).toEqual([]);
});

it('AC-17-39: bảng đang xem mà không nghe được: tải lại trước khi cũ quá 60 giây, giờ cập nhật là lúc tải cuối; không giành lại chỗ nghe, thôi xem thì thôi tải', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const t = await setup(9);
  await t.openAll();
  t.titles.set(1, 'mới');
  await t.tick(49);
  expect(t.loads(1)).toBe(1);
  await t.tick(50);
  expect([t.loads(1), t.changes(1)]).toEqual([2, 2]);
  // Màn hình hỏi lại vì có tin `changed`.
  expect(await t.get(1)).toMatchObject({ syncedAt: T0 + 50_000, board: { cards: [{ card: { title: 'mới' } }] } });
  await new Promise((ok) => setTimeout(ok, 200));
  expect([t.loads(1), t.listening()]).toEqual([2, [2, 3, 4, 5, 6, 7, 8, 9]]);
  await t.tick(100);
  expect(t.loads(1)).toBe(3);
  // Lần này không ai hỏi lại.
  await t.tick(200);
  expect(t.loads(1)).toBe(3);
}, 20_000);

it('màn hình nói rõ `opened`: hỏi lại thì không giành chỗ dù đã lâu, vừa mở thì giành chỗ ngay dù vừa tải xong', async () => {
  const t = await setup(9);
  await t.openAll();
  const settle = () => new Promise((ok) => setTimeout(ok, 200));
  // Bảng 1 đã nhường chỗ. Hỏi lại sau rất lâu: được bản mới, không được nghe.
  t.titles.set(1, 'mới');
  t.env.setNow(T0 + 60_000);
  expect((await t.get(1, false)).board?.cards[0]?.card.title).toBe('mới');
  await settle();
  expect(t.listening()).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
  // Vừa tải xong ở trên, mà người dùng mở bảng này.
  await t.get(1, true);
  await vi.waitFor(() => expect(t.listening()).toEqual([1, 3, 4, 5, 6, 7, 8, 9]), { timeout: 10_000 });
});

it('engine khởi động lại lúc màn hình đang mở bảng: lần hỏi lại đầu tiên vẫn tính là mở', async () => {
  const t = await setup(9);
  const mirror = t.mirror();
  for (let n = 1; n <= 8; n++) await mirror.board(id('L', n));
  await vi.waitFor(() => expect(t.listening()).toHaveLength(8), { timeout: 10_000 });
  await mirror.board(id('L', 9), 'user', false);
  await vi.waitFor(() => expect(t.listening()).toEqual([2, 3, 4, 5, 6, 7, 8, 9]), { timeout: 10_000 });
});

it('AC-17-39: máy tự đọc bảng: không giành chỗ nghe của bảng người dùng mở, bản cũ hơn 60 giây thì tải lại', async () => {
  const t = await setup(9);
  const mirror = t.mirror();
  const read = async (n: number) => (await mirror.board(id('L', n), 'app'))?.cards[0]?.card.title;
  for (let n = 1; n <= 8; n++) {
    await mirror.board(id('L', n));
    await vi.waitFor(() => expect(t.open.has(n)).toBe(true), { timeout: 10_000 });
  }
  expect(await read(9)).toBe('cũ');
  t.titles.set(9, 'mới');
  t.env.setNow(T0 + 59_000);
  expect([await read(9), t.loads(9)]).toEqual(['cũ', 1]);
  t.env.setNow(T0 + 60_000);
  expect([await read(9), t.loads(9)]).toEqual(['mới', 2]);
  expect([t.listening(), t.refused]).toEqual([[1, 2, 3, 4, 5, 6, 7, 8], []]);
});

it('tải lại hỏng mà bản đã cũ từ 60 giây → máy không dùng bản cũ; màn hình vẫn xem được kèm giờ cập nhật', async () => {
  const t = await setup(1, 1);
  await t.openAll();
  const mirror = t.mirror();
  const [one, take] = [id('L', 1), () => mirror.board(id('L', 1), 'app')];
  // Trạm chỉ cho một luồng và màn hình đã giữ luồng đó, nên bảng của máy này không được nghe.
  expect(await take()).not.toBeNull();
  t.broken.add(1);
  t.env.setNow(T0 + 59_000);
  await expect(take()).resolves.not.toBeNull();
  t.env.setNow(T0 + 60_000);
  await expect(take()).rejects.toMatchObject({ error: { code: 'internal' } });
  // Chưa tới lúc tải lại thì cũng vậy.
  await expect(take()).rejects.toMatchObject({ error: { code: 'internal' } });
  expect([(await mirror.board(one))?.cards[0]?.card.title, mirror.syncedAt(one)]).toEqual(['cũ', T0]);
});

it('kết nối đổi giữa lúc tải nên bản vừa tải bị bỏ → máy cũng không dùng bản cũ', async () => {
  const t = await setup(1, 1);
  await t.openAll();
  const mirror = t.mirror();
  await mirror.board(id('L', 1), 'app');
  t.env.setNow(T0 + 60_000);
  mirror.calls.mockResolvedValueOnce({ client: 'kết nối cũ', board: board([card(1)]) });
  await expect(mirror.board(id('L', 1), 'app')).rejects.toMatchObject({ error: { reason: 'station_offline' } });
});

it('mất mạng → máy dùng được bản chưa quá 60 giây, quá thì không', async () => {
  const t = await setup(1);
  const mirror = t.mirror();
  const take = () => mirror.board(id('L', 1), 'app');
  expect(await take()).not.toBeNull();
  await t.s.close();
  mirror.ask();
  await vi.waitFor(() => expect(mirror.connection()).toBe('offline'), { timeout: 3000 });
  t.env.setNow(T0 + 59_000);
  await expect(take()).resolves.not.toBeNull();
  t.env.setNow(T0 + 60_000);
  await expect(take()).rejects.toMatchObject({ error: { reason: 'station_offline' } });
  expect(await mirror.board(id('L', 1))).not.toBeNull();
});

it('nhịp xem lại: bảng đang nghe trực tiếp không bị tải lại', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const t = await setup(9);
  await t.openAll();
  for (const at of [60, 120, 180]) {
    await t.get(2);
    await t.tick(at);
  }
  expect([t.loads(2), t.loads(1)]).toEqual([1, 2]);
}, 20_000);

it('nhịp xem lại ngừng hỏi trạm khi mất mạng', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const t = await setup(1, 1);
  await t.openAll();
  const mirror = t.mirror();
  const look = () => mirror.board(id('L', 1));
  await look();
  await look();
  await vi.waitFor(() => expect(t.refused).toHaveLength(1), { timeout: 10_000 });
  await t.tick(50);
  expect(mirror.calls).toHaveBeenCalledTimes(2);
  await look();
  await t.s.close();
  mirror.ask();
  await vi.waitFor(() => expect(mirror.connection()).toBe('offline'), { timeout: 3000 });
  await t.tick(200);
  expect(mirror.calls).toHaveBeenCalledTimes(2);
}, 20_000);

it('trạm không còn project → trả chỗ nghe cho bảng khác, dù màn hình vẫn hỏi', async () => {
  const t = await setup(9);
  await t.openAll();
  t.titles.set(9, null);
  t.env.setNow(T0 + 60_000);
  t.open.get(9)?.destroy();
  await vi.waitFor(async () => expect((await t.get(9)).board).toBeNull(), { timeout: 3000 });
  await t.get(9);
  await t.get(1);
  await vi.waitFor(() => expect(t.listening()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]), { timeout: 3000 });
});

it('trạm từ chối luồng dù chưa đủ 8 → không ghi là vừa cập nhật; đang xem thì vẫn được tải lại', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const t = await setup(2, 1);
  await t.openAll();
  expect([t.listening(), t.refused]).toEqual([[1], [2]]);
  t.titles.set(2, 'mới');
  t.env.setNow(T0 + 20_000);
  // Bị từ chối thì app thử lại sau vài giây, và mỗi lần đều hỏi thăm trạm.
  const asked = t.asked();
  await vi.waitFor(() => expect(t.asked()).toBeGreaterThan(asked), { timeout: 5000 });
  await new Promise((ok) => setTimeout(ok, 100));
  expect([(await t.get(1)).syncedAt, (await t.get(2)).syncedAt]).toEqual([T0 + 20_000, T0]);
  await t.tick(50);
  expect(t.loads(2)).toBe(2);
  expect(await t.get(2)).toMatchObject({ syncedAt: T0 + 50_000, board: { cards: [{ card: { title: 'mới' } }] } });
}, 20_000);

it('mất mạng → trả ngay bản đang có, không đợi trạm', async () => {
  const t = await setup(9);
  await t.openAll();
  await t.s.close();
  await t.e.until('offline');
  // Máy trạm nhận kết nối mà không trả lời: hỏi nó là phải đợi hết giờ.
  closers.push((await fakeStation(() => undefined, t.s.cert, '127.0.0.1', t.s.port)).close);
  t.env.setNow(T0 + 600_000);
  const late = new Promise((ok) => setTimeout(ok, 500, 'phải đợi'));
  expect(await Promise.race([t.get(1).then((x) => x.syncedAt), late])).toBe(T0);
});

it('trạm không còn project → màn hình hỏi lại bao nhiêu lần cũng không báo "đã đổi" thêm', async () => {
  const t = await setup(1);
  await t.get(1);
  t.titles.set(1, null);
  t.env.setNow(T0 + 60_000);
  t.open.get(1)?.destroy();
  await vi.waitFor(async () => expect((await t.get(1)).board).toBeNull(), { timeout: 3000 });
  const before = t.changes(1);
  for (let i = 0; i < 3; i++) await t.get(1);
  expect(t.changes(1)).toBe(before);
});
