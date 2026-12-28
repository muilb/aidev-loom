// Nối dây service-memory (T-15-02, ADR-013 §2): engine-host gọi `registerMemoryHandlers(router, deps)` trong danh sách registrar. Từ T-15-15
// router truyền vào là lớp bọc cùng `services`, chuyển mọi `handle` về router của engine và giữ handler `memory.tryRetrieve` cho `memory.eval.run`.
import { kernelEnv } from '@aidev/kernel/testing';
import { describe, expect, it, vi } from 'vitest';
import { tempHome } from './helpers.ts';

const registerMemoryHandlers = vi.hoisted(() => vi.fn());
vi.mock('@aidev/service-memory', async (original) => ({ ...(await original<object>()), registerMemoryHandlers }));

const { defaultEngineGit, handlerRegistrars } = await import('../src/index.ts');

describe('engine-host nối dây service-memory (T-15-02, T-15-04)', () => {
  it('handlerRegistrars gọi registerMemoryHandlers đúng một lần với router, onError và DB của engine', () => {
    const onError = vi.fn();
    const env = kernelEnv();
    try {
      for (const reg of handlerRegistrars({ git: null, onError })) reg(env.router);
      expect(registerMemoryHandlers).toHaveBeenCalledTimes(1);
      expect(registerMemoryHandlers).toHaveBeenCalledWith(expect.objectContaining({ services: env.router.services }), { onError, db: env.router.services.db, totals: expect.any(Function) });
    } finally {
      env.close();
    }
  });

  it('T-15-03, T-15-13, T-15-16: engine có git thì nối cổng đọc `.aidev/memory/`, danh sách file, commit cấu hình, `memory.yaml`, git cho "cần xác minh" và cỡ file lõi (T-12-33)', () => {
    registerMemoryHandlers.mockClear();
    const git = defaultEngineGit(tempHome(), () => {});
    const env = kernelEnv();
    try {
      for (const reg of handlerRegistrars({ git })) reg(env.router);
      expect(registerMemoryHandlers).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ services: env.router.services }), { db: env.router.services.db, totals: expect.any(Function), tree: { treeHash: expect.any(Function), read: expect.any(Function) }, files: expect.any(Function), commit: expect.any(Function), configFile: expect.any(Function), coreFiles: expect.any(Function), verify: { changedSince: expect.any(Function) } });
    } finally {
      env.close();
    }
  });
});
