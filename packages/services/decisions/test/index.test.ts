import type { KernelRouter } from '@aidev/kernel';
import { describe, expect, it, vi } from 'vitest';
import { type DecisionsApiPorts, providerQuestion, registerDecisionsHandlers } from '../src/index.ts';

describe('service-decisions — API (T-14-11)', () => {
  it('registerDecisionsHandlers đăng ký đúng bốn handler, không đẩy event (hành vi: engine-host/test/decisions-wiring.test.ts)', () => {
    const router = { services: {}, handle: vi.fn(), publish: vi.fn() };
    registerDecisionsHandlers(router as unknown as KernelRouter, {} as DecisionsApiPorts);
    expect(router.handle.mock.calls.map((c) => c[0] as string)).toEqual(['decisions.list', 'decisions.get', 'decisions.status', 'decision.test']);
    expect(router.publish).not.toHaveBeenCalled();
  });

  it('providerQuestion: options / levels → criteria, bỏ `other`', () => {
    const instructions = 'Q?';
    expect(providerQuestion({ type: 'choice', instructions, options: { a: 'x', b: null }, other: false })).toEqual({ type: 'choice', instructions, criteria: { a: 'x', b: null } });
    expect(providerQuestion({ type: 'score', instructions, levels: ['low', 'high'] })).toEqual({ type: 'score', instructions, criteria: ['low', 'high'] });
    expect(providerQuestion({ type: 'noul', instructions })).toEqual({ type: 'noul', instructions });
    const criteria = { true: 't', false: 'f' };
    expect(providerQuestion({ type: 'noul', instructions, criteria })).toEqual({ type: 'noul', instructions, criteria });
  });
});
