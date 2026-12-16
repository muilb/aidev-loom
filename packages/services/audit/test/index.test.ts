import type { KernelRouter } from '@aidev/kernel';
import { describe, expect, it, vi } from 'vitest';
import { registerAuditHandlers } from '../src/index.ts';

describe('service-audit — khung (T-06-44, ADR-014 §2)', () => {
  it('registerAuditHandlers chưa đăng ký handler hay đẩy event nào', () => {
    const router = { services: {}, handle: vi.fn(), publish: vi.fn() } as unknown as KernelRouter;
    registerAuditHandlers(router);
    expect(router.handle).not.toHaveBeenCalled();
    expect(router.publish).not.toHaveBeenCalled();
  });
});
