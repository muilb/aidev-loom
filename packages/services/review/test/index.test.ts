import type { KernelRouter } from '@aidev/kernel';
import { describe, expect, it, vi } from 'vitest';
import { registerReviewHandlers } from '../src/index.ts';

describe('service-review — khung (T-06-44, ADR-014 §2)', () => {
  it('registerReviewHandlers chỉ đăng ký `session.findings` (T-09-15), `approval.decide` (T-09-03), `finding.dismiss` / `reopen` (T-09-05), không đẩy event', () => {
    const router = { services: {}, handle: vi.fn(), publish: vi.fn() } as unknown as KernelRouter;
    registerReviewHandlers(router);
    expect(vi.mocked(router.handle).mock.calls.map(([name]) => name)).toEqual(['session.findings', 'approval.decide', 'finding.dismiss', 'finding.reopen']);
    expect(router.publish).not.toHaveBeenCalled();
  });
});
