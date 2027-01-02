import { describe, expect, it } from 'vitest';
import { ApiErrorSchema, apiError, ENGINE_UNAVAILABLE, EngineConnectionSchema, isEngineUp } from '../src/index.ts';

describe('EngineConnection (01 §4, F16 R29)', () => {
  it('AC-16-26: bốn trạng thái; cause / restarting chỉ đi cùng down', () => {
    expect(EngineConnectionSchema.safeParse({ state: 'starting', generation: 1 }).success).toBe(true);
    expect(EngineConnectionSchema.safeParse({ state: 'ready', generation: 2 }).success).toBe(true);
    expect(EngineConnectionSchema.safeParse({ state: 'stopped', generation: 2 }).success).toBe(true);
    const down = { state: 'down', generation: 1, cause: 'exited', restarting: true };
    expect(EngineConnectionSchema.safeParse(down).success).toBe(true);
    expect(EngineConnectionSchema.safeParse({ ...down, cause: 'fatal', restarting: false }).success).toBe(true);
    expect(EngineConnectionSchema.safeParse({ state: 'down', generation: 1 }).success).toBe(false);
    expect(EngineConnectionSchema.safeParse({ state: 'down', generation: 1, cause: 'exited' }).success).toBe(false);
    expect(EngineConnectionSchema.safeParse({ state: 'ready', generation: 1, restarting: true }).success).toBe(false);
  });

  it('AC-16-29: problem chỉ đi cùng fatal đã thôi mở lại', () => {
    const given = { state: 'down', generation: 1, cause: 'fatal', restarting: false, problem: 'data_too_new' };
    expect(EngineConnectionSchema.safeParse(given).success).toBe(true);
    for (const bad of [{ restarting: true }, { cause: 'exited' }, { problem: 'other' }]) expect(EngineConnectionSchema.safeParse({ ...given, ...bad }).success).toBe(false);
    expect(EngineConnectionSchema.safeParse({ state: 'ready', generation: 1, problem: 'data_too_new' }).success).toBe(false);
  });

  it('generation từ 1, số nguyên; trường lạ bị từ chối', () => {
    expect(EngineConnectionSchema.safeParse({ state: 'ready', generation: 0 }).success).toBe(false);
    expect(EngineConnectionSchema.safeParse({ state: 'ready', generation: 1.5 }).success).toBe(false);
    expect(EngineConnectionSchema.safeParse({ state: 'ready', generation: 1, pid: 42 }).success).toBe(false);
    expect(EngineConnectionSchema.safeParse({ state: 'gone', generation: 1 }).success).toBe(false);
  });

  it('AC-16-31: `oldDataNotKeptAt` chỉ có khi `ready`', () => {
    const ok = (c: object): boolean => EngineConnectionSchema.safeParse({ generation: 1, oldDataNotKeptAt: 5, ...c }).success;
    expect([ok({ state: 'ready' }), ok({ state: 'starting' }), ok({ state: 'down', cause: 'exited', restarting: true })]).toEqual([true, false, false]);
  });

  it('lần mở đầu chưa phải ngắt, mở lại thì là; engine_unavailable là reason hợp lệ của internal (02 §13)', () => {
    expect(isEngineUp({ state: 'ready', generation: 3 })).toBe(true);
    expect(isEngineUp({ state: 'starting', generation: 1 })).toBe(true);
    expect(isEngineUp({ state: 'starting', generation: 3 })).toBe(false);
    expect(isEngineUp({ state: 'stopped', generation: 1 })).toBe(false);
    expect(isEngineUp({ state: 'down', generation: 3, cause: 'exited', restarting: true })).toBe(false);
    const err = apiError('internal', 'Engine không chạy', { reason: ENGINE_UNAVAILABLE });
    expect(ApiErrorSchema.safeParse(err).success).toBe(true);
  });
});
