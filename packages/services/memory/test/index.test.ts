import type { KernelRouter } from '@aidev/kernel';
import { describe, expect, it, vi } from 'vitest';
import { registerMemoryHandlers } from '../src/index.ts';

describe('service-memory — khung (T-15-02, ADR-013 §2)', () => {
  it('registerMemoryHandlers chưa đăng ký handler hay đẩy event nào', () => {
    const router = { services: {}, handle: vi.fn(), publish: vi.fn() } as unknown as KernelRouter;
    registerMemoryHandlers(router);
    registerMemoryHandlers(router, { onError: vi.fn() });
    expect(router.handle).not.toHaveBeenCalled();
    expect(router.publish).not.toHaveBeenCalled();
  });
});
