import { stepRegistry, type StepContext } from '@aidev/kernel';
import { describe, expect, it } from 'vitest';
import { BUILTIN_STEP_TYPES, PHASE2_SKELETON_OWNERS, skeletonStep } from '../src/index.ts';

const PHASE2_IDS = ['agent', 'check', 'policy', 'approval', 'input', 'git.commit', 'git.pr', 'decide'];

describe('step type Phase 2 — khung rỗng (T-06-09, 02 §4)', () => {
  it('BUILTIN_STEP_TYPES đăng ký đủ step type Phase 2, không trùng id', () => {
    expect(BUILTIN_STEP_TYPES.map((t) => t.id).sort()).toEqual([...PHASE2_IDS].sort());
    const reg = stepRegistry(BUILTIN_STEP_TYPES);
    for (const id of PHASE2_IDS) expect(reg.get(id)?.id, id).toBe(id);
  });

  it('khung nhận mọi `with` và trả failed: internal_error "chưa cài đặt"', async () => {
    for (const id of Object.keys(PHASE2_SKELETON_OWNERS) as (keyof typeof PHASE2_SKELETON_OWNERS)[]) {
      const t = skeletonStep(id);
      const raw = { anything: [1, 'x'] };
      expect(t.parseConfig(raw)).toBe(raw);
      expect(t.parseConfig(undefined)).toBeUndefined();
      const res = await t.run({} as StepContext<unknown>);
      expect(res).toMatchObject({ status: 'failed', reason: 'internal_error' });
      expect(res.status === 'failed' && res.message).toContain(`step type ${id} chưa cài đặt (${PHASE2_SKELETON_OWNERS[id]}`);
    }
  });
});
