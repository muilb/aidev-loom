import type { KernelRouter } from '@aidev/kernel';
import { describe, expect, it, vi } from 'vitest';
import { registerReviewHandlers } from '../src/index.ts';

describe('service-review — khung (T-06-44, ADR-014 §2)', () => {
  it('registerReviewHandlers chỉ đăng ký query `session.findings` (T-09-15), không đẩy event', () => {
    const router = { services: {}, handle: vi.fn(), publish: vi.fn() } as unknown as KernelRouter;
    registerReviewHandlers(router);
    expect(vi.mocked(router.handle).mock.calls.map(([name]) => name)).toEqual(['session.findings']);
    expect(router.publish).not.toHaveBeenCalled();
  });
});
