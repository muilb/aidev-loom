// T-06-16: gateway của StepContext chưa có feature chủ → ném `unsupported` (đồng bộ hay promise bị từ chối theo chữ ký).
import { ApiFailure, STEP_GATEWAY_KEYS } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { UNSUPPORTED_STEP_GATEWAYS, unsupportedStepGateways } from '../src/step-gateways.ts';

const code = (e: unknown) => (e instanceof ApiFailure ? [e.error.code, e.error.reason] : e);

describe('engine-host — gateway rỗng của StepContext (T-06-16)', () => {
  it('đủ 6 gateway; mọi phương thức báo unsupported reason step_gateway_unsupported', async () => {
    const g = unsupportedStepGateways({ sessionId: 'S', stepRunId: 'R', projectId: null });
    expect(g).toBe(UNSUPPORTED_STEP_GATEWAYS);
    expect(Object.keys(g).sort()).toEqual([...STEP_GATEWAY_KEYS].sort());
    const asyncCalls: (() => Promise<unknown>)[] = [
      () => g.checks.run({}),
      () => g.git.commit('m'),
      () => g.git.baseStatus(),
      () => g.git.pushAndPr(),
      () => g.decide.ask({} as never),
      () => g.memory.select({} as never),
      () => g.artifacts.write('a.txt', 'x'),
    ];
    for (const call of asyncCalls) await expect(call().catch(code)).resolves.toEqual(['unsupported', 'step_gateway_unsupported']);
    const syncCalls: (() => unknown)[] = [
      () => g.human.requestApproval({ kind: 'plan', title: 't', payload: {} }),
      () => g.human.requestInput({ question: 'q', schema: {} }),
      () => g.human.outcome('t'),
      () => g.decide.recordHuman('p', 'x'),
    ];
    for (const call of syncCalls) {
      let err: unknown;
      try {
        call();
      } catch (e) {
        err = e;
      }
      expect(code(err)).toEqual(['unsupported', 'step_gateway_unsupported']);
    }
  });
});
