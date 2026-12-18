import { describe, expect, it } from 'vitest';
import { createNetworkMock, NetworkBlockedError } from '../src/index.ts';

describe('mock mạng dùng chung (AC-14-06, INV-17)', () => {
  it('trả lời theo thứ tự, ghi request (header chữ thường), đếm theo host', async () => {
    const net = createNetworkMock({ replies: [{ status: 429, headers: { 'Retry-After': '1' } }, { status: 200, body: { ok: true } }] });
    const a = await net.fetch('https://api.typesafe.ai/v1/systemone', { method: 'post', headers: { Authorization: 'Bearer k' }, body: '{}' });
    expect(a.status).toBe(429);
    expect(a.ok).toBe(false);
    expect(a.headers.get('retry-after')).toBe('1');
    const b = await net.fetch(new URL('https://api.typesafe.ai/v1/models'));
    expect(await b.json()).toEqual({ ok: true });
    expect(net.requests[0]).toMatchObject({ method: 'POST', headers: { authorization: 'Bearer k' }, body: '{}' });
    expect(net.calls()).toBe(2);
    expect(net.calls('api.typesafe.ai')).toBe(2);
    expect(net.calls('api.aimlapi.com')).toBe(0);
  });

  it('request không có câu trả lời → lỗi như mất mạng, vẫn được đếm', async () => {
    const net = createNetworkMock();
    await expect(net.fetch('https://api.typesafe.ai/v1/systemone')).rejects.toBeInstanceOf(NetworkBlockedError);
    expect(net.calls()).toBe(1);
  });

  it('route theo request; treo / chậm tôn trọng huỷ', async () => {
    const net = createNetworkMock({ route: (r) => (r.url.endsWith('/slow') ? { status: 200, delayMs: 5_000 } : 'hang') });
    const ac = new AbortController();
    const p = net.fetch('https://x.test/slow', { signal: ac.signal });
    const q = net.fetch('https://x.test/hang', { signal: ac.signal });
    ac.abort(new Error('huỷ'));
    await expect(p).rejects.toThrow('huỷ');
    await expect(q).rejects.toThrow('huỷ');
  });

  it('install() thay globalThis.fetch và khôi phục', async () => {
    const before = globalThis.fetch;
    const net = createNetworkMock({ replies: [{ status: 204 }] });
    const restore = net.install();
    try {
      expect((await globalThis.fetch('https://api.typesafe.ai/v1/models')).status).toBe(204);
      expect(net.calls('api.typesafe.ai')).toBe(1);
    } finally {
      restore();
    }
    expect(globalThis.fetch).toBe(before);
  });
});
