// `memory.config` (tab Memory của project, F12 R3b; T-12-33): mặc định ← `.aidev/memory.yaml` ← ghi đè trên máy, kích thước
// file lõi; đúng contract; lỗi như các query memory khác.
import { DEFAULT_MEMORY_CONFIG, ENGINE_QUERIES } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import { describe, expect, it, vi } from 'vitest';
import { type MemoryDeps, registerMemoryHandlers } from '../src/index.ts';

const SHA = 'c'.repeat(40);
type Handler = (input: { projectId: string }) => Promise<unknown>;

function configQuery(deps: MemoryDeps): Handler {
  const handlers = new Map<string, Handler>();
  registerMemoryHandlers({ services: {}, handle: (name: string, h: Handler) => handlers.set(name, h), publish: vi.fn() } as unknown as KernelRouter, deps);
  const h = handlers.get('memory.config');
  if (!h) throw new Error('chưa đăng ký memory.config');
  return h;
}

const call = async (deps: MemoryDeps) => ENGINE_QUERIES['memory.config'].output.parse(await configQuery(deps)({ projectId: 'p1' }));
const ports = (over: Partial<MemoryDeps> = {}): MemoryDeps => ({
  commit: () => Promise.resolve({ root: '/r', configSha: SHA, settings: {} }),
  configFile: () => Promise.resolve(null),
  coreFiles: () => Promise.resolve([]),
  ...over,
});

describe('service-memory — memory.config (F12 R3b, T-12-33)', () => {
  it('không có file, không ghi đè → mặc định, bật', async () => {
    const out = await call(ports());
    expect(out).toEqual({ configSha: SHA, effective: { enabled: true, ...DEFAULT_MEMORY_CONFIG }, file: { present: false, values: null, issue: null }, project: {}, coreFiles: [] });
  });

  it('ghi đè trên máy thắng .aidev/memory.yaml, file thắng mặc định; kích thước file lõi theo cổng, đọc ở commit cấu hình', async () => {
    const configFile = vi.fn((_root: string, _sha: string) => Promise.resolve({ text: 'schema: aidev/memory@1\nlevel: deep\nconsolidate: "off"\nholdout: 3\n' }));
    const coreFiles = vi.fn((_root: string, _sha: string) => Promise.resolve([{ path: 'CLAUDE.md' as const, bytes: 9000 }, { path: 'AGENTS.md' as const, bytes: null }]));
    const settings = { enabled: false, level: 'lean' as const };
    const out = await call(ports({ commit: () => Promise.resolve({ root: '/r', configSha: SHA, settings }), configFile, coreFiles }));
    expect(out.effective).toMatchObject({ enabled: false, level: 'lean', consolidate: 'off', holdout: 3, retrieval: DEFAULT_MEMORY_CONFIG.retrieval });
    expect(out.file).toEqual({ present: true, values: { schema: 'aidev/memory@1', level: 'deep', consolidate: 'off', holdout: 3 }, issue: null });
    expect(out.project).toEqual(settings);
    expect(out.coreFiles).toEqual([{ path: 'CLAUDE.md', bytes: 9000 }, { path: 'AGENTS.md', bytes: null }]);
    expect(configFile).toHaveBeenCalledWith('/r', SHA);
    expect(coreFiles).toHaveBeenCalledWith('/r', SHA);
  });

  it('file sai / major lạ / symlink → bỏ qua kèm lý do, dùng mặc định; cổng commit cũ không có settings → không ghi đè', async () => {
    const run = (read: { text: string } | { skipped: string }) => call(ports({ commit: () => Promise.resolve({ root: '/r', configSha: SHA }), configFile: () => Promise.resolve(read) }));
    expect((await run({ text: 'schema: aidev/memory@2\n' })).file).toEqual({ present: true, values: null, issue: 'unsupported_major: aidev/memory@2' });
    expect((await run({ text: 'schema: aidev/memory@1\nlevel: huge\n' })).file).toMatchObject({ values: null, issue: 'invalid: level' });
    const link = await run({ skipped: 'symlink' });
    expect(link.file).toEqual({ present: true, values: null, issue: 'symlink' });
    expect(link.effective).toEqual({ enabled: true, ...DEFAULT_MEMORY_CONFIG });
    expect(link.project).toEqual({});
  });

  it('chưa nối cổng → unsupported; không có project / commit → not_found; git lỗi → memory_unreadable, ghi log', async () => {
    const error = (code: string, reason: string) => ({ error: { code, reason } });
    await expect(configQuery({})({ projectId: 'p1' })).rejects.toMatchObject(error('unsupported', 'not_configured'));
    await expect(configQuery(ports({ coreFiles: undefined }))({ projectId: 'p1' })).rejects.toMatchObject(error('unsupported', 'not_configured'));
    await expect(configQuery(ports({ commit: () => Promise.resolve(null) }))({ projectId: 'p1' })).rejects.toMatchObject(error('not_found', 'project_not_found'));
    await expect(configQuery(ports({ commit: () => Promise.resolve({ root: '/r', configSha: null }) }))({ projectId: 'p1' })).rejects.toMatchObject(error('not_found', 'config_commit_not_found'));
    const onError = vi.fn();
    await expect(configQuery(ports({ onError, coreFiles: () => Promise.reject(new Error('git hỏng')) }))({ projectId: 'p1' })).rejects.toMatchObject(error('internal', 'memory_unreadable'));
    expect(onError).toHaveBeenCalledExactlyOnceWith(new Error('git hỏng'));
  });
});
