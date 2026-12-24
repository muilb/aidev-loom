// T-12-42: bản đóng gói E2E đổi host của Jev sang máy chủ giả trên loopback (`AIDEV_E2E_JEV_URL`, chỉ sau `__AIDEV_E2E__`).
// Adapter Jev thật vẫn đọc khoá từ env và gửi request; chỉ gốc URL đổi. Ngoài loopback → ném (engine báo fatal).
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createProviderRegistry } from '@aidev/kernel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { E2E_JEV_URL_ENV, e2eDeps, e2eOverrides, jevFetchTo } from '../src/e2e-deps.ts';
import { type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

/** Khoá giả dựng lúc chạy (secret-scan không báo nhầm). */
const KEY = ['e2e', 'jev', randomBytes(12).toString('hex')].join('_');
const KEY_ENV = 'JEV_E2E_VAL';

const closers: (() => void)[] = [];
afterEach(() => {
  closers.splice(0).reverse().forEach((f) => f());
  vi.unstubAllEnvs();
});

type Seen = { method: string; url: string; authOk: boolean };

/** Máy chủ Jev giả: `GET /v1/models` 200 khi đúng khoá, 401 khi sai; ghi method, path, khoá có đúng không (không ghi khoá). */
async function fakeJev(): Promise<{ origin: string; seen: Seen[] }> {
  const seen: Seen[] = [];
  const server = http.createServer((req, res) => {
    const authOk = req.headers.authorization === `Bearer ${KEY}`;
    seen.push({ method: req.method ?? '', url: req.url ?? '', authOk });
    res.writeHead(authOk ? 200 : 401, { 'content-type': 'application/json' });
    res.end(authOk ? JSON.stringify({ data: [{ id: 'jev-latest' }] }) : JSON.stringify({ detail: 'Invalid API key' }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  closers.push(() => server.close());
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
}

describe('AIDEV_E2E_JEV_URL — máy chủ Jev giả của bản E2E (T-12-42)', () => {
  it('T-12-42: chỉ nhận http://<loopback>:<cổng> không path; vắng / rỗng → không đổi host', () => {
    expect(e2eOverrides({})).toEqual({});
    expect(e2eOverrides({ [E2E_JEV_URL_ENV]: '' })).toEqual({});
    expect(e2eOverrides({ [E2E_JEV_URL_ENV]: 'http://127.0.0.1:4100' })).toEqual({ jevOrigin: 'http://127.0.0.1:4100' });
    expect(e2eOverrides({ [E2E_JEV_URL_ENV]: 'http://localhost:4100/' })).toEqual({ jevOrigin: 'http://localhost:4100' });
    for (const bad of ['https://127.0.0.1:4100', 'http://example.test:4100', 'http://127.0.0.1', 'http://127.0.0.1:4100/v1', 'http://u:p@127.0.0.1:4100', 'http://127.0.0.1:4100/?a=1', 'không phải url']) {
      expect(() => e2eOverrides({ [E2E_JEV_URL_ENV]: bad }), bad).toThrow(new RegExp(E2E_JEV_URL_ENV));
    }
  });

  it('T-12-42: jevFetchTo giữ path + query của URL profile, đổi gốc; header / method / body đi nguyên', async () => {
    const net = vi.fn((_url: string, _init: unknown) => Promise.resolve(new Response('{}', { status: 200 })));
    vi.stubGlobal('fetch', net);
    closers.push(() => vi.unstubAllGlobals());
    const init = { method: 'POST', headers: { authorization: 'Bearer x' }, body: '{"a":1}', signal: new AbortController().signal };
    await jevFetchTo('http://127.0.0.1:4100')('https://api.typesafe.ai/v1/systemone?x=1', init);
    expect(net).toHaveBeenCalledWith('http://127.0.0.1:4100/v1/systemone?x=1', init);
  });

  it('T-12-42, AC-12-17: engine nối jevFetch → decisions.status hỏi máy chủ giả bằng khoá đọc từ biến cấu hình; khoá không có trong phản hồi', async () => {
    const jev = await fakeJev();
    vi.stubEnv(KEY_ENV, KEY);
    const deps = e2eDeps({ [E2E_JEV_URL_ENV]: jev.origin }, () => null);
    const keyring = { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: randomBytes(32).toString('hex') }] };
    const engine: Engine = startEngine({ aidevHome: tempHome(), keyring, dbFile: ':memory:', providers: createProviderRegistry(), ...(deps.jevFetch ? { jevFetch: deps.jevFetch } : {}) });
    closers.push(() => engine.close());
    let seq = 0;
    const call = async (kind: 'query' | 'command', name: string, input: unknown) =>
      (await engine.dispatch({ apiVersion: 1, id: `c${seq++}`, kind, name, input } as never)) as unknown as { ok: boolean; output: { key?: string; keyEnv?: string } };
    expect((await call('command', 'settings.update', { decisions: { keyEnv: KEY_ENV } })).ok).toBe(true);
    const status = await call('query', 'decisions.status', {});
    expect(status.output).toMatchObject({ key: 'ok', keyEnv: KEY_ENV });
    expect(JSON.stringify(status).includes(KEY)).toBe(false);
    expect(jev.seen).toEqual([{ method: 'GET', url: '/v1/models', authOk: true }]);
    // Khoá sai → máy chủ giả trả 401 → "khoá sai": request thật sự mang khoá của biến đang cấu hình.
    vi.stubEnv(KEY_ENV, `${KEY}x`);
    expect((await call('query', 'decisions.status', {})).output.key).toBe('invalid');
    expect(jev.seen.at(-1)).toEqual({ method: 'GET', url: '/v1/models', authOk: false });
  });
});
