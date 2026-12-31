// T-17-29: trạm khởi động lại làm đứt kết nối app đang giữ sẵn (F17 R24, R25; issue #748). Trạm giả đóng kết nối cũ ngay khi nhận
// yêu cầu, nên lỗi luôn xảy ra, không phụ thuộc hệ điều hành báo đứt sớm hay muộn.
import { afterEach, expect, it } from 'vitest';
import { StationClient } from '../src/index.ts';
import { outgoing, outgoingJoin } from '../src/outgoing.ts';
import { HELLO, fakeStation, json } from './station.ts';

const ID = '01J0000000000000000000000A';
const COMMENT = outgoing('card.comment', { cardId: ID, text: 'x' });
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
});
const problem = (p: Promise<unknown>) => p.then(() => 'không lỗi', (e: { problem?: unknown }) => e.problem ?? e);

/** `restart()`: mọi kết nối đang mở thành kết nối cũ. `resetAll`: kết nối mới cũng đứt, trừ `hello`. */
async function setup() {
  const state = { resetAll: false, garbage: false, hello: HELLO as unknown };
  const open = new Set<unknown>();
  const old = new Set<unknown>();
  const s = await fakeStation((r, res) => {
    open.add(res.socket);
    if (state.garbage) return void res.socket?.end('không phải HTTP\r\n\r\n');
    if (old.has(res.socket) || (state.resetAll && r.path !== '/v1/hello')) return void res.socket?.destroy();
    json(res, r.path === '/v1/hello' ? state.hello : r.path === '/v1/commands' ? { ok: true, seq: 7 } : []);
  });
  const c = new StationClient({ address: s.address, cert: s.cert, deviceKey: () => `aidst_${'ab'.repeat(32)}` });
  cleanups.push(s.close, () => c.close());
  await c.projects();
  const restart = () => (open.forEach((x) => old.add(x)), void s.seen.splice(0));
  return { s, c, state, restart };
}

it('lệnh đi trên kết nối cũ đã đứt → so lại phiên bản rồi gửi lại đúng mã lệnh, một lần', async () => {
  const { s, c, restart } = await setup();
  restart();
  await expect(c.command(ID, COMMENT)).resolves.toEqual({ ok: true, seq: 7 });
  expect(s.paths()).toEqual(['/v1/commands', '/v1/hello', '/v1/commands']);
  expect(s.seen[2]?.body).toEqual(s.seen[0]?.body);
});

it('nhiều kết nối cũ cùng đứt → vẫn chỉ gửi lại một lần, trên kết nối mới', async () => {
  const { s, c, restart } = await setup();
  await Promise.all([c.projects(), c.projects(), c.projects()]);
  restart();
  await expect(c.projects()).resolves.toEqual([]);
  expect(s.paths()).toEqual(['/v1/projects', '/v1/hello', '/v1/projects']);
});

it('kết nối mới cũng đứt → báo không nối được, không gửi mãi', async () => {
  const { s, c, state, restart } = await setup();
  restart();
  state.resetAll = true;
  expect(await problem(c.projects())).toEqual({ kind: 'unreachable' });
  expect(s.paths()).toEqual(['/v1/projects', '/v1/hello', '/v1/projects']);
});

it('AC-17-30: trạm khởi động lại bằng phiên bản khác → báo lệch phiên bản, không gửi lại lệnh', async () => {
  const { s, c, state, restart } = await setup();
  restart();
  state.hello = { ...HELLO, protocol: HELLO.protocol + 1, version: '9.0.0' };
  expect(await problem(c.command(ID, COMMENT))).toEqual({ kind: 'version', outdated: 'app', stationVersion: '9.0.0' });
  expect(s.paths()).toEqual(['/v1/commands', '/v1/hello']);
});

it('kết nối mới đứt, hoặc kết nối cũ trả lời sai dạng → không phải kết nối cũ đã đứt, không gửi lại', async () => {
  const { s, c, state } = await setup();
  state.garbage = true;
  expect(await problem(c.projects())).toEqual({ kind: 'unreachable' });
  expect(s.paths()).toEqual(['/v1/hello', '/v1/projects', '/v1/projects']);

  const t = await fakeStation((_, res) => void res.destroy());
  const fresh = new StationClient({ address: t.address, cert: t.cert, deviceKey: () => null });
  cleanups.push(t.close, () => fresh.close());
  expect(await problem(fresh.hello())).toEqual({ kind: 'unreachable' });
  expect(t.paths()).toEqual(['/v1/hello']);
});

it('tham gia bằng mã mời → không tự gửi lại', async () => {
  const { s, c, restart } = await setup();
  restart();
  expect(await problem(c.join(outgoingJoin('0'.repeat(26), 'Máy A')))).toEqual({ kind: 'unreachable' });
  expect(s.paths()).toEqual(['/v1/join']);
});
