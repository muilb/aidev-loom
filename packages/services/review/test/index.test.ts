import type { KernelRouter } from '@aidev/kernel';
import { describe, expect, it, vi } from 'vitest';
import { registerReviewHandlers } from '../src/index.ts';

describe('service-review — khung (T-06-44, ADR-014 §2)', () => {
  it('registerReviewHandlers chưa đăng ký handler hay đẩy event nào', () => {
    const router = { services: {}, handle: vi.fn(), publish: vi.fn() } as unknown as KernelRouter;
    registerReviewHandlers(router);
    expect(router.handle).not.toHaveBeenCalled();
    expect(router.publish).not.toHaveBeenCalled();
  });
});
