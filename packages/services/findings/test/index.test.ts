import type { KernelRouter } from '@aidev/kernel';
import { describe, expect, it, vi } from 'vitest';
import { registerFindingsHandlers } from '../src/index.ts';

describe('service-findings — khung (T-07-03, ADR-027)', () => {
  it('registerFindingsHandlers chỉ đăng ký `session.findings` (T-09-15), `session.reviews` (T-07-12), `finding.dismiss` / `reopen` (T-09-05), không đẩy event', () => {
    const router = { services: {}, handle: vi.fn(), publish: vi.fn() } as unknown as KernelRouter;
    registerFindingsHandlers(router);
    expect(vi.mocked(router.handle).mock.calls.map(([name]) => name)).toEqual(['session.findings', 'session.reviews', 'finding.dismiss', 'finding.reopen']);
    expect(router.publish).not.toHaveBeenCalled();
  });
});
