// T-17-14: trả lời bất thường của trạm: chuyển hướng, quá cỡ, im lặng (plan F17 §4).
import { afterEach, expect, it, vi } from 'vitest';
import { MAX_REPLY, StationClient } from '../src/client.ts';
import type * as Pin from '../src/pin.ts';
import { HELLO, fakeStation, json } from './station.ts';

vi.mock('../src/pin.ts', async (original) => ({ ...(await original<typeof Pin>()), IDLE_MS: 500 }));

type Res = Parameters<typeof json>[0];
const KEY = `aidst_${'ab'.repeat(32)}`;
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
});

async function ask(answer: (res: Res) => void) {
  const s = await fakeStation((r, res) => (r.path === '/v1/hello' ? json(res, HELLO) : answer(res)));
  const c = new StationClient({ address: s.address, cert: s.cert, deviceKey: () => KEY });
  cleanups.push(() => c.close(), s.close);
  const problem = await c.projects().then(() => null, (e: { problem?: unknown }) => e.problem ?? e);
  return { problem, paths: s.paths() };
}

it('trạm chuyển hướng → không đi theo, nên không gửi khoá sang nơi khác', async () => {
  const other = await fakeStation((_r, res) => json(res, []));
  cleanups.push(other.close);
  const { problem, paths } = await ask((res) => void res.writeHead(307, { location: `${other.address}/v1/projects` }).end());
  expect([problem, paths, other.seen]).toEqual([{ kind: 'bad_reply' }, ['/v1/hello', '/v1/projects'], []]);
});

it('trả lời quá cỡ → dừng đọc, không đợi hết', async () => {
  // Trạm không kết thúc câu trả lời: chỉ dừng được vì đã quá cỡ.
  const { problem } = await ask((res) => void res.writeHead(200).write(Buffer.alloc(MAX_REPLY + 1, ' ')));
  expect(problem).toEqual({ kind: 'too_large' });
});

it('trạm im lặng, chưa trả lời hoặc đang trả lời dở → hết giờ, coi như mất nối', async () => {
  expect((await ask(() => undefined)).problem).toEqual({ kind: 'unreachable' });
  expect((await ask((res) => void res.writeHead(200).write('['))).problem).toEqual({ kind: 'unreachable' });
});
