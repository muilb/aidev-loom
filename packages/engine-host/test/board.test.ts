// T-17-16: bảng việc nối vào engine thật (F17 R2b, R31): DB thật, cài đặt thật, khoá do main cất.
import { TEST_KEYRING } from '@aidev/kernel/testing';
import type { StationKeyRequest } from '@aidev/contracts';
import { createServer } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { type Engine, startEngine, stationKeyChannel } from '../src/index.ts';
import { joinedHome } from './helpers.ts';

const KEY = `aidst_${'ab'.repeat(32)}`;
let engine: Engine | undefined;
afterEach(() => engine?.close());

it('ngắt trạm trên DB thật: xoá khoá ở main và danh tính, giữ chứng chỉ; settings.update không ghi được chứng chỉ', async () => {
  const cert = { pem: 'x', fingerprint: 'a'.repeat(64) };
  const sent: StationKeyRequest[] = [];
  const key = stationKeyChannel(KEY, (m) => {
    sent.push(m);
    queueMicrotask(() => key.onResult({ type: 'station_key', requestId: m.requestId, ok: true }));
  });
  engine = startEngine({ aidevHome: joinedHome({ cert, level: 0 }), keyring: TEST_KEYRING, stationKey: key, workflowsDir: null });
  const call = (kind: string, name: string, input: unknown = {}) => engine?.dispatch({ apiVersion: 1, id: 'x', kind, name, input } as never);
  expect(await call('query', 'board.status')).toMatchObject({ ok: true, output: { connection: 'connecting', unsent: 0 } });
  expect(await call('command', 'settings.update', { board: { cert } })).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
  expect(await call('command', 'settings.update', { board: { maxSessions: 2 } })).toMatchObject({ ok: true });
  expect(await call('command', 'board.leave', { confirmed: true })).toMatchObject({ ok: true });
  expect(sent.map((m) => m.key)).toEqual([null]);
  expect(await call('query', 'settings.get')).toMatchObject({ output: { board: { joined: null, cert, level: 0, maxSessions: 2 } } });
  expect(await call('query', 'board.status')).toMatchObject({ output: { connection: 'not_joined' } });
});

it('đổi địa chỉ trạm ở settings.update → engine nối tới địa chỉ mới ngay', async () => {
  let calls = 0;
  const server = createServer((socket) => (calls++, socket.destroy()));
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const home = joinedHome({ address: 'https://127.0.0.1:1', cert: { pem: 'x', fingerprint: 'a'.repeat(64) } });
  engine = startEngine({ aidevHome: home, keyring: TEST_KEYRING, stationKey: stationKeyChannel(KEY, () => undefined), workflowsDir: null });
  const address = `https://127.0.0.1:${(server.address() as { port: number }).port}`;
  await engine.dispatch({ apiVersion: 1, id: 'x', kind: 'command', name: 'settings.update', input: { board: { address } } } as never);
  await vi.waitFor(() => expect(calls).toBe(1));
  server.close();
});
