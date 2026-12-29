import { MemoryLintOutputSchema } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import { describe, expect, it, vi } from 'vitest';
import { type MemoryDeps, registerMemoryHandlers } from '../src/index.ts';

describe('service-memory — đăng ký handler (T-15-02, T-15-13)', () => {
  const lint = (deps?: MemoryDeps) => {
    const handle = vi.fn<(name: string, h: (input: { projectId: string }) => Promise<unknown>) => void>();
    const publish = vi.fn();
    registerMemoryHandlers({ services: {}, handle, publish } as unknown as KernelRouter, deps);
    expect(handle.mock.calls.map((c) => c[0])).toEqual(['memory.lint', 'memory.list', 'memory.get', 'memory.usage', 'memory.tryRetrieve', 'memory.config']);
    expect(publish).not.toHaveBeenCalled();
    return (handle.mock.calls[0] as (typeof handle.mock.calls)[number])[1]({ projectId: 'p1' });
  };

  it('memory.lint: chưa nối git → unsupported; không có project / commit cấu hình → not_found; không đọc được kho → lỗi, không trả rỗng', async () => {
    const sha = 'c'.repeat(40);
    const onError = vi.fn();
    const tree = { treeHash: () => Promise.resolve('a'.repeat(40)), read: () => Promise.reject(new Error('git hỏng')) };
    const files = () => Promise.resolve([]);
    const deps = (at: { root: string; configSha: string | null } | null): MemoryDeps => ({ tree, files, onError, commit: () => Promise.resolve(at) });
    const error = (code: string, reason: string) => ({ error: { code, reason } });
    await expect(lint()).rejects.toMatchObject(error('unsupported', 'not_configured'));
    await expect(lint(deps(null))).rejects.toMatchObject(error('not_found', 'project_not_found'));
    await expect(lint(deps({ root: '/r', configSha: null }))).rejects.toMatchObject(error('not_found', 'config_commit_not_found'));
    expect(onError).not.toHaveBeenCalled();
    await expect(lint(deps({ root: '/r', configSha: sha }))).rejects.toMatchObject(error('internal', 'memory_unreadable'));
    expect(onError).toHaveBeenCalledExactlyOnceWith(new Error('git hỏng'));
  });

  it('memory.lint: trả tối đa 500 mục kèm `truncated`, lỗi đứng trước cảnh báo; đúng contract', async () => {
    const run = async (n: number) => {
      const files = [...Array.from({ length: n - 1 }, (_, i) => ({ path: `.aidev/memory/a${i}x.md`, text: `---\nid: a${i}x\ntitle: T${i}\nsummary: s\ntype: moc\n---\n` })), { path: '.aidev/memory/z.md', text: '' }];
      const out = await lint({
        tree: { treeHash: () => Promise.resolve('a'.repeat(40)), read: () => Promise.resolve({ files, skipped: [] }) }, files: () => Promise.resolve([]),
        commit: () => Promise.resolve({ root: '/r', configSha: 'c'.repeat(40) }),
      });
      return MemoryLintOutputSchema.parse(out);
    };
    expect(await run(500)).toMatchObject({ units: 499, truncated: false });
    const cut = await run(501);
    expect([cut.units, cut.issues.length, cut.truncated, cut.issues[0]?.severity]).toEqual([500, 500, true, 'error']);
  });
});
