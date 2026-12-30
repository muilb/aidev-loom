import {
  API_VERSION,
  ApiFailure,
  ENGINE_QUERIES,
  SlotsTopicEventSchema,
  apiError,
  type ApiName,
  type SlotsTopicEvent,
} from '@aidev/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createDevEngine, createFakeEngine } from '../src/dev/fake-engine.ts';
import { connectEngine, EngineUnavailableError } from '../src/engine/connect.ts';
import { toApiError, type AidevBridge } from '../src/engine/transport.ts';

const slots: SlotsTopicEvent = { type: 'slots', running: 1, maxParallel: 2, queued: 0, providers: [] };

async function rejection(p: Promise<unknown>): Promise<ApiFailure> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ApiFailure);
  return err as ApiFailure;
}

describe('engine giả theo EngineApi của contracts (T-16-03, README phase1 §6)', () => {
  it('handler nhận input đã parse (có mặc định INV-11), input gốc không bị đổi, lời gọi được ghi lại', async () => {
    const engine = createFakeEngine();
    const input = {};
    engine.handle('approvals.pending', (x) => {
      expect(x).toEqual({ limit: 50 });
      return { items: [], nextCursor: null };
    });
    await expect(engine.call('approvals.pending', input)).resolves.toEqual({ items: [], nextCursor: null });
    expect(input).toEqual({});
    expect(engine.calls).toEqual([{ name: 'approvals.pending', input: {} }]);
  });

  it('INV-11: input sai schema (limit vượt trần) → `invalid_input` + fieldErrors, handler không chạy', async () => {
    const handler = vi.fn(() => ({ items: [], nextCursor: null }));
    const engine = createFakeEngine({ handlers: { 'approvals.pending': handler } });
    const err = await rejection(engine.call('approvals.pending', { limit: 501 }));
    expect(err.error).toMatchObject({ code: 'invalid_input', fieldErrors: { limit: 'too_big' } });
    expect(handler).not.toHaveBeenCalled();
  });

  it('02 §13: tên không có trong EngineApi → `not_found`; chưa có handler → `unsupported`', async () => {
    const engine = createFakeEngine();
    const unknown = await rejection(engine.call('nope' as ApiName, {} as never));
    expect(unknown.error.code).toBe('not_found');
    const missing = await rejection(engine.call('settings.get', {}));
    expect(missing.error).toMatchObject({ code: 'unsupported', reason: 'fake_not_implemented' });
  });

  it('02 §13: handler ném ApiFailure → lời gọi bị từ chối đúng mã', async () => {
    const engine = createFakeEngine({
      handlers: {
        'settings.get': () => {
          throw new ApiFailure(apiError('conflict', 'busy', { reason: 'settings_locked' }));
        },
      },
    });
    const err = await rejection(engine.call('settings.get', {}));
    expect(err.error).toMatchObject({ code: 'conflict', reason: 'settings_locked' });
  });

  it('output handler sai schema → `internal` (engine giả không được lệch engine thật)', async () => {
    const engine = createFakeEngine({ handlers: { ping: () => ({ pong: true }) as never } });
    const err = await rejection(engine.call('ping', {}));
    expect(err.error).toMatchObject({ code: 'internal', reason: 'fake_output_schema' });
  });

  it('NFR-03: subscribe / emit bất đồng bộ theo batch; huỷ đăng ký thì không nhận nữa', async () => {
    const engine = createFakeEngine();
    const got: SlotsTopicEvent[][] = [];
    const off = engine.subscribe('slots', (evs) => got.push(evs));
    expect(engine.subscriberCount('slots')).toBe(1);
    const second = { ...slots, running: 2 };
    engine.emit('slots', [slots, second]);
    expect(got).toEqual([]);
    await Promise.resolve();
    expect(got).toEqual([[slots, second]]);
    for (const e of got[0] ?? []) expect(SlotsTopicEventSchema.safeParse(e).success).toBe(true);
    off();
    expect(engine.subscriberCount('slots')).toBe(0);
    engine.emit('slots', [slots]);
    await Promise.resolve();
    expect(got).toHaveLength(1);
  });

  it('NFR-03: emit validate event theo schema topic và batch 1…1000; topic lạ bị từ chối', () => {
    const engine = createFakeEngine();
    expect(() => engine.emit('approvals', [{ type: 'approvals', pending: -1 }])).toThrow();
    expect(() => engine.emit('slots', [])).toThrow(/1…1000/);
    expect(() => engine.subscribe('nope' as 'slots', () => undefined)).toThrow();
    expect(() => engine.emit('approvals', [{ type: 'approvals', pending: 0 }])).not.toThrow();
  });

  it('engine dev: `ping` khớp schema contracts, có độ trễ giả lập', async () => {
    vi.useFakeTimers();
    try {
      const engine = createDevEngine();
      const p = engine.call('ping', {});
      await vi.advanceTimersByTimeAsync(50);
      const out = await p;
      expect(ENGINE_QUERIES.ping.output.parse(out)).toEqual({ pong: true, apiVersion: API_VERSION });
    } finally {
      vi.useRealTimers();
    }
  });

  it('F16 R6: engine dev trả hàng "Cần bạn" rỗng đúng schema', async () => {
    vi.useFakeTimers();
    try {
      const p = createDevEngine().call('approvals.pending', {});
      await vi.advanceTimersByTimeAsync(50);
      expect(ENGINE_QUERIES['approvals.pending'].output.parse(await p)).toEqual({ items: [], nextCursor: null });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('toApiError (02 §13)', () => {
  it('lấy ApiError từ ApiFailure và từ object `{ error }` qua contextBridge; còn lại → `internal`', () => {
    const e = apiError('not_found', 'x', { reason: 'project_missing' });
    expect(toApiError(new ApiFailure(e))).toEqual(e);
    expect(toApiError({ error: e })).toEqual(e);
    expect(toApiError({ error: { code: 'bogus' } })).toMatchObject({ code: 'internal', reason: 'client_error' });
    expect(toApiError(new Error('boom'))).toMatchObject({ code: 'internal', message: 'boom' });
  });
});

describe('connectEngine', () => {
  it('dùng bridge preload `window.aidev` khi có', async () => {
    const st = { status: 'ok' as const, keyCount: 1 };
    const audit = { state: async () => st, rotateKey: async () => st, resetKey: async () => st };
    const window = { openSession: () => undefined, focusMain: () => undefined, onNavigate: () => () => undefined };
    const shell = { openExternal: async () => ({ ok: true as const }), openSessionFolder: async () => ({ ok: true as const }), openLicenses: async () => ({ ok: true as const }) };
    const bridge: AidevBridge = Object.assign(createFakeEngine(), { dialog: { pickFolder: async () => null }, audit, window, shell });
    await expect(connectEngine({ aidev: bridge })).resolves.toBe(bridge);
  });

  it('không có bridge: bản dev dùng engine giả, bản build báo lỗi', async () => {
    vi.stubEnv('DEV', true);
    const dev = await connectEngine({});
    await expect(dev.call('ping', {})).resolves.toEqual({ pong: true, apiVersion: API_VERSION });
    vi.stubEnv('DEV', false);
    await expect(connectEngine({})).rejects.toBeInstanceOf(EngineUnavailableError);
    vi.unstubAllEnvs();
  });
});
