import { stepRegistry } from '@aidev/kernel';
import { describe, expect, it } from 'vitest';
import { BUILTIN_STEP_TYPES } from '../src/index.ts';

const PHASE2_IDS = ['agent', 'check', 'policy', 'approval', 'input', 'git.commit', 'git.pr', 'decide', 'review'];

describe('step type Phase 2 (02 §4)', () => {
  it('BUILTIN_STEP_TYPES đăng ký đủ step type Phase 2, không trùng id', () => {
    expect(BUILTIN_STEP_TYPES.map((t) => t.id).sort()).toEqual([...PHASE2_IDS].sort());
    const reg = stepRegistry(BUILTIN_STEP_TYPES);
    for (const id of PHASE2_IDS) expect(reg.get(id)?.id, id).toBe(id);
  });
});
