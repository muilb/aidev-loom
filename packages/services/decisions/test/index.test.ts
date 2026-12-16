import type { KernelRouter } from '@aidev/kernel';
import { describe, expect, it, vi } from 'vitest';
import { registerDecisionsHandlers } from '../src/index.ts';

describe('service-decisions — khung (T-06-44, ADR-014 §2)', () => {
  it('registerDecisionsHandlers chưa đăng ký handler hay đẩy event nào', () => {
    const router = { services: {}, handle: vi.fn(), publish: vi.fn() } as unknown as KernelRouter;
    registerDecisionsHandlers(router);
    expect(router.handle).not.toHaveBeenCalled();
    expect(router.publish).not.toHaveBeenCalled();
  });
});
