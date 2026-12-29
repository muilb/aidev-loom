// T-09-02: engine-host nối `ReviewPort` (F09) vào runtime của lõi và push ban đầu topic `approvals`. Bản thật của
// `service-review` (T-09-03) là mặc định; test đầu dùng port giả.
import { runtimeOf, type ReviewPort } from '@aidev/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { type Engine, type SnapshotServices, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

function boot(review?: ReviewPort) {
  const engine = startEngine({ aidevHome: tempHome(), keyring: null, dbFile: ':memory:', onError: () => {}, ...(review ? { review } : {}) });
  engines.push(engine);
  return engine;
}

describe('engine-host nối ReviewPort (T-09-02)', () => {
  it('có port → runtime.review, push ban đầu approvals lấy số đang chờ từ port', () => {
    let pending = 3;
    const review: ReviewPort = { newApproval: () => { throw new Error('không gọi'); }, outcome: () => null, pending: () => pending };
    const engine = boot(review);
    expect(runtimeOf(engine.services)?.review).toBe(review);
    const approvals = (engine.services as typeof engine.services & SnapshotServices).approvals;
    expect(approvals?.snapshot()).toEqual({ type: 'approvals', pending: 3 });
    pending = 0;
    expect(approvals?.snapshot()).toEqual({ type: 'approvals', pending: 0 });
  });

  it('T-09-03: không truyền port → nối bản của service-review (bảng approvals thật), push ban đầu pending = 0', () => {
    const engine = boot();
    const review = runtimeOf(engine.services)?.review;
    expect(review?.submit).toBeTypeOf('function');
    expect(review?.pending()).toBe(0);
    expect((engine.services as typeof engine.services & SnapshotServices).approvals?.snapshot()).toEqual({ type: 'approvals', pending: 0 });
  });
});
