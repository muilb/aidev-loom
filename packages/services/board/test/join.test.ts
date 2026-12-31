// T-17-16: nối, ngắt trạm và trạng thái nối (F17 R1, R2, R2b, R4, R33, R35).
import { DEFAULT_BOARD_SETTINGS } from '@aidev/contracts';
import { kernelEnv } from '@aidev/kernel/testing';
import { RETRY_MS } from '@aidev/service-station-link';
import { expect, it, vi } from 'vitest';
import { CODE, ID, JOINED, KEY, engine, reason, station } from './setup.ts';
import { HELLO, testCert } from '@aidev/service-station-link/testing';

it('nối: xác nhận chứng chỉ rồi mới gửi mã mời; xong thì cất khoá, ghi audit và nối được', async () => {
  const s = await station();
  const e = engine();
  expect(await reason(e, 'board.join', { code: CODE, deviceName: 'Máy A' })).toBe('cert_not_confirmed');
  const { fingerprint, known } = await e.env.call('board.probe', { address: s.address });
  expect([fingerprint, known, s.seen]).toEqual([s.cert.fingerprint, 'none', []]);
  await e.env.call('board.confirmCert', { address: s.address, fingerprint });
  e.remember();
  await expect(e.env.call('board.join', { code: CODE, deviceName: 'Máy A' })).resolves.toEqual({ member: { id: ID, name: 'An' } });
  expect(e.remembered()).toBe(0);
  await e.until('online');
  expect(s.seen.find((r) => r.path === '/v1/join')).toMatchObject({ body: { code: CODE, deviceName: 'Máy A' }, key: undefined });
  expect([e.settings().joined, e.keys.current()]).toEqual([JOINED, KEY]);
  expect(e.changes()).toEqual([['cert_confirmed', 'user'], ['joined', 'user']]);
  expect(await e.env.call('board.status', {})).toMatchObject({ stationVersion: HELLO.version, unsent: 0 });
  expect(JSON.stringify([e.env.events, e.env.published])).not.toMatch(new RegExp(`${KEY}|${CODE}`));
});

it('dấu khác lúc người dùng xem → không lưu; máy không cất được khoá hoặc không ghi được audit → chưa nối; biết trước thì không gửi mã mời', async () => {
  const s = await station();
  const e = engine();
  expect(await reason(e, 'board.confirmCert', { address: s.address, fingerprint: 'a'.repeat(64) })).toBe('cert_changed');
  expect(e.settings()).toEqual(DEFAULT_BOARD_SETTINGS);
  const saved = { address: s.address, cert: s.cert };
  const noKey = engine(saved);
  noKey.keys.save = () => Promise.resolve({ ok: false, reason: 'no_safe_storage' });
  expect(await reason(noKey, 'board.join', { code: CODE, deviceName: 'Máy A' })).toBe('key_storage_unavailable');
  expect(noKey.settings().joined).toBeNull();
  const asked = s.seen.length;
  noKey.keys.check = () => Promise.resolve({ ok: false, reason: 'no_safe_storage' });
  expect(await reason(noKey, 'board.join', { code: CODE, deviceName: 'Máy A' })).toBe('key_storage_unavailable');
  await expect(engine(saved, null, kernelEnv({ keyring: null })).env.call('board.join', { code: CODE, deviceName: 'Máy A' })).rejects.toThrow();
  expect(s.seen).toHaveLength(asked);
});

it('AC-17-19: chưa tham gia → không có kết nối nào tới trạm', async () => {
  const s = await station();
  const e = engine({ address: s.address, cert: s.cert }, KEY); // lần ngắt trước chưa xoá được tệp khoá ở main
  await new Promise((ok) => setTimeout(ok, 50));
  expect([(await e.env.call('board.status', {})).connection, s.seen, e.keys.current()]).toEqual(['not_joined', [], null]);
});

it('AC-17-21: chứng chỉ khác → không gửi gì; xác nhận dấu mới → nối lại, khoá giữ nguyên', async () => {
  const s = await station();
  const e = engine({ address: s.address, cert: testCert(), joined: JOINED }, KEY);
  await e.until('cert_changed');
  expect(s.seen).toEqual([]);
  expect(await e.env.call('board.probe', { address: s.address })).toMatchObject({ known: 'different' });
  await e.env.call('board.confirmCert', { address: s.address, fingerprint: s.cert.fingerprint });
  await e.until('online');
  expect([e.keys.current(), s.seen.at(-1)?.key]).toEqual([KEY, `Bearer ${KEY}`]);
});

it('AC-17-17: khoá bị thu hồi → xoá khoá, bỏ hàng chờ, báo người dùng, không hỏi trạm nữa; nối lại bằng mã mới được', async () => {
  const s = await station();
  s.refuse = 'revoked';
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED }, KEY, kernelEnv(), undefined, undefined, [JSON.stringify({ name: 'card.release', input: { cardId: ID, claimToken: ID, reason: 'x' } })]);
  expect((await e.env.call('board.status', {})).unsent).toBe(1);
  e.remember();
  await e.until('revoked');
  await vi.waitFor(() => expect(e.env.published.flatMap((p) => p.events)).toContainEqual({ type: 'notice', notice: 'key_revoked', projectId: null, cardId: null }), { timeout: 10_000 });
  expect([e.keys.current(), e.changes(), (await e.env.call('board.status', {})).unsent, e.remembered()]).toEqual([null, [['revoked', 'system']], 0, 0]);
  s.refuse = null;
  await e.env.call('board.join', { code: CODE, deviceName: 'Máy A' });
  await e.until('online');
});

it('ngắt → xoá khoá và danh tính, giữ chứng chỉ, không gọi trạm nữa', async () => {
  const s = await station();
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED }, KEY);
  await e.until('online');
  const asked = s.seen.length;
  e.remember();
  await e.env.call('board.leave', { confirmed: true });
  await e.until('not_joined');
  expect([e.keys.current(), e.settings().joined, e.settings().cert, e.changes(), e.remembered()]).toEqual([null, null, s.cert, [['left', 'user']], 0]);
  expect(s.seen).toHaveLength(asked);
  await vi.waitFor(async () => expect(await s.sockets()).toBe(0), { timeout: 10_000 });
});

it('trạm không nhận khoá này → thôi hỏi, giữ khoá, chờ người dùng nối lại', async () => {
  const s = await station();
  s.refuse = 'unauthorized';
  const timers = vi.spyOn(globalThis, 'setTimeout');
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED }, KEY);
  await e.until('revoked');
  await new Promise((ok) => setTimeout(ok, 20));
  expect([e.keys.current(), timers.mock.calls.filter(([, ms]) => ms === RETRY_MS[0])]).toEqual([KEY, []]);
  timers.mockRestore();
});

it('đổi địa chỉ trạm trong cài đặt → hỏi trạm mới ngay; đổi mục khác thì giữ kết nối', async () => {
  const s = await station();
  const e = engine({ address: 'https://127.0.0.1:1', cert: s.cert, joined: JOINED }, KEY);
  await e.until('offline');
  e.edit({ address: s.address });
  await e.until('online');
  const asked = s.seen.length;
  e.edit({ maxSessions: 2 });
  await new Promise((ok) => setTimeout(ok, 30));
  expect(s.seen).toHaveLength(asked);
});

it('mất nối → offline, trạm chạy lại thì tự nối', async () => {
  const s = await station();
  await s.close();
  const e = engine({ address: s.address, cert: s.cert, joined: JOINED }, KEY);
  await e.until('offline');
  await station(s.cert, s.port);
  await vi.waitFor(async () => expect((await e.env.call('board.status', {})).connection).toBe('online'), { timeout: 5000 });
  const told = e.env.published.flatMap((p) => p.events as { status?: { connection: string } }[]).map((x) => x.status?.connection);
  expect(told).toEqual(['offline', 'online']);
});
