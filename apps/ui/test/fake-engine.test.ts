import { describe, expect, it, vi } from 'vitest';
import { createDevEngine, createFakeEngine } from '../src/dev/fake-engine.ts';
import { connectEngine, EngineUnavailableError } from '../src/engine/connect.ts';
import { EngineCallError, type AidevBridgeLike } from '../src/engine/transport.ts';

describe('engine giả (T-16-03)', () => {
  it('gọi handler đã đăng ký, ghi lại lời gọi, input được sao chép', async () => {
    const engine = createFakeEngine();
    const input = { name: 'web-shop' };
    engine.handle('demo.echo', (x) => {
      (x as { name: string }).name = 'đổi';
      return x;
    });
    await expect(engine.call('demo.echo', input)).resolves.toEqual({ name: 'đổi' });
    expect(input.name).toBe('web-shop');
    expect(engine.calls).toEqual([{ name: 'demo.echo', input }]);
  });

  it('lệnh chưa có handler → lỗi `unsupported` (02 §13)', async () => {
    const engine = createFakeEngine();
    const err = await engine.call('nope', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EngineCallError);
    expect((err as EngineCallError).code).toBe('unsupported');
  });

  it('handler ném EngineCallError → lời gọi bị từ chối đúng mã', async () => {
    const engine = createFakeEngine({
      handlers: {
        'demo.fail': () => {
          throw new EngineCallError('not_found', 'missing', 'project_missing');
        },
      },
    });
    await expect(engine.call('demo.fail', null)).rejects.toMatchObject({ code: 'not_found', reason: 'project_missing' });
  });

  it('subscribe / emit bất đồng bộ theo lô; huỷ đăng ký thì không nhận nữa', async () => {
    const engine = createFakeEngine();
    const got: unknown[][] = [];
    const off = engine.subscribe('sessions', (evs) => got.push([...evs]));
    expect(engine.subscriberCount('sessions')).toBe(1);
    engine.emit('sessions', [{ a: 1 }, { a: 2 }]);
    expect(got).toEqual([]);
    await Promise.resolve();
    expect(got).toEqual([[{ a: 1 }, { a: 2 }]]);
    off();
    expect(engine.subscriberCount('sessions')).toBe(0);
    engine.emit('sessions', [{ a: 3 }]);
    await Promise.resolve();
    expect(got).toHaveLength(1);
  });

  it('độ trễ giả lập', async () => {
    vi.useFakeTimers();
    try {
      const engine = createDevEngine();
      const p = engine.call('ping', {});
      await vi.advanceTimersByTimeAsync(50);
      await expect(p).resolves.toEqual({ ok: true });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('connectEngine', () => {
  it('dùng bridge preload `window.aidev` khi có', async () => {
    const bridge: AidevBridgeLike = { call: async () => null, subscribe: () => () => undefined };
    await expect(connectEngine({ aidev: bridge })).resolves.toBe(bridge);
  });

  it('không có bridge: bản dev dùng engine giả, bản build báo lỗi', async () => {
    vi.stubEnv('DEV', true);
    const dev = await connectEngine({});
    await expect(dev.call('ping', {})).resolves.toEqual({ ok: true });
    vi.stubEnv('DEV', false);
    await expect(connectEngine({})).rejects.toBeInstanceOf(EngineUnavailableError);
    vi.unstubAllEnvs();
  });
});
