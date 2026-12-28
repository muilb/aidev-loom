// Phần memory của snapshot session (F15 R14, R54; 02 §3.10, §3.9b) — T-15-09. Nguồn và git giả; bản git thật ở
// `engine-host/test/memory-snapshot.test.ts`.
import { DEFAULT_MEMORY_CONFIG, type MemoryLoadRef, type MemorySource, type ProjectMemorySettings } from '@aidev/contracts';
import type { SnapshotScope } from '@aidev/kernel';
import { describe, expect, it, vi } from 'vitest';
import { type MemorySnapshotDeps, memorySnapshotSlots, parseMemoryConfigFile } from '../src/index.ts';

const source = (id: string, version: (ref: MemoryLoadRef) => Promise<string> = async (r) => `${id}@${r.configSha}`): MemorySource => ({
  id, tier: 'semantic', version: vi.fn(version), load: async () => [],
});

function harness(o: { yaml?: string | null; skipped?: string; settings?: ProjectMemorySettings; noProject?: boolean; failTeam?: boolean } = {}) {
  const errors: string[] = [];
  const team = source('team', o.failTeam ? async () => { throw new Error('git hỏng'); } : undefined);
  const episodes = source('episodes');
  const personal = source('personal');
  const deps: MemorySnapshotDeps = {
    project: vi.fn(async (_id: string, at: string | undefined) => (o.noProject ? null : { root: '/r', configSha: at ?? 'base1', settings: o.settings ?? {} })),
    configFile: vi.fn(async () => (o.skipped ? { skipped: o.skipped } : o.yaml === undefined || o.yaml === null ? null : { text: o.yaml })),
    sources: { team, episodes, personal },
    onError: (e) => void errors.push(e instanceof Error ? e.message : String(e)),
  };
  const [versions, config] = memorySnapshotSlots(deps);
  if (!versions || !config) throw new Error('thiếu khe');
  const build = async (scope: Partial<SnapshotScope> = {}) => {
    const s: SnapshotScope = { projectId: 'p', entry: { workflow: {} as never, source: 'built-in', hash: '' }, ...scope };
    return { versions: await versions.build(s), config: await config.build(s) };
  };
  return { deps, build, errors, team, episodes, personal, keys: [versions.key, config.key] };
}

describe('memory trong snapshot session (F15 R54, T-15-09)', () => {
  it('AC-15-25 (một phần: phiên bản nguồn trong snapshot): ghi phiên bản từng nguồn ở commit cấu hình đã chốt + cấu hình mặc định; hai khe đọc chung một lần', async () => {
    const h = harness();
    expect(h.keys).toEqual(['memoryVersions', 'memoryConfig']);
    const r = await h.build({ configAt: 'pin1' });
    expect(r.versions).toEqual({ team: 'team@pin1', episodes: 'episodes@pin1', personal: 'personal@pin1' });
    expect(r.config).toEqual({ ...DEFAULT_MEMORY_CONFIG, enabled: true, configSha: 'pin1', memoryHoldout: false });
    expect(h.deps.project).toHaveBeenCalledTimes(1);
    expect(h.deps.project).toHaveBeenCalledWith('p', 'pin1');
    expect(h.deps.configFile).toHaveBeenCalledWith('/r', 'pin1');
    expect(h.team.version).toHaveBeenCalledWith({ projectId: 'p', root: '/r', configSha: 'pin1' });
    expect(h.errors).toEqual([]);
  });

  it('`.aidev/memory.yaml` thắng mặc định; ghi đè của project thắng file; tắt nguồn episodes → không ghi phiên bản episodes', async () => {
    const yaml = 'schema: aidev/memory@1\nlevel: deep\nretrieval: { active: score@1, shadow: [] }\nsources: { episodes: false }\n';
    const r = await harness({ yaml }).build();
    expect(r.config).toMatchObject({ level: 'deep', retrieval: { active: 'score@1', shadow: [] }, sources: { episodes: false }, memoryHoldout: false });
    expect(r.versions).toEqual({ team: 'team@base1', personal: 'personal@base1' });
    const over = await harness({ yaml, settings: { level: 'lean', retrieval: { active: 'navigate@1', shadow: ['score@1'] } } }).build();
    expect(over.config).toMatchObject({ level: 'lean', retrieval: { active: 'navigate@1', shadow: ['score@1'] } });
  });

  it('project tắt memory → khe phiên bản trống, khe cấu hình ghi `enabled: false`; không đọc nguồn nào', async () => {
    const h = harness({ settings: { enabled: false } });
    const r = await h.build();
    expect(r.versions).toBeNull();
    expect(r.config).toMatchObject({ enabled: false, memoryHoldout: false });
    expect(h.team.version).not.toHaveBeenCalled();
  });

  it('session không project, project không còn hay chưa có commit → cả hai khe trống', async () => {
    expect(await harness().build({ projectId: null })).toEqual({ versions: null, config: null });
    expect(await harness({ noProject: true }).build()).toEqual({ versions: null, config: null });
  });

  it('02 §3.9b: file sai, major chưa hỗ trợ, YAML hỏng, file bị bỏ khi đọc → bỏ qua file, dùng mặc định, ghi lý do ngắn (không trích nội dung)', async () => {
    const cases: [ReturnType<typeof harness>, string][] = [
      [harness({ yaml: 'schema: aidev/memory@2\nlevel: deep\n' }), 'unsupported_major: aidev/memory@2'],
      [harness({ yaml: 'schema: aidev/memory@1\nlevel: rat-sau\n' }), 'invalid: level'],
      [harness({ yaml: 'schema: aidev/memory@1\nla: 1\n' }), 'invalid: (gốc)'],
      [harness({ yaml: 'level: deep\n' }), 'invalid: schema'],
      [harness({ yaml: 'schema: [\n' }), 'yaml_invalid'],
      [harness({ yaml: `schema: aidev/memory@1\n# ${'x'.repeat(70_000)}\n` }), 'too_large'],
      [harness({ skipped: 'symlink' }), 'symlink'],
    ];
    for (const [h, issue] of cases) {
      const r = await h.build();
      expect(r.config).toMatchObject({ level: 'standard', retrieval: DEFAULT_MEMORY_CONFIG.retrieval, fileIssue: issue });
      expect(r.versions).not.toBeNull();
      expect(h.errors).toEqual([expect.stringContaining(issue)]);
    }
  });

  it('YAML dùng alias bị từ chối (chống nở cấp số nhân); khoá hợp lệ đọc đúng', () => {
    expect(parseMemoryConfigFile({ text: 'schema: aidev/memory@1\na: &x [1]\nb: *x\n' }).issue).toBe('yaml_invalid');
    expect(parseMemoryConfigFile({ text: 'schema: aidev/memory@1\nholdout: 0\ntypes: [pitfall]\n' })).toEqual({ file: { schema: 'aidev/memory@1', holdout: 0, types: ['pitfall'] } });
    expect(parseMemoryConfigFile(null)).toEqual({ file: null });
  });

  it('đọc nguồn lỗi → không chặn tạo session: cả hai khe trống, log một dòng', async () => {
    const h = harness({ failTeam: true });
    expect(await h.build()).toEqual({ versions: null, config: null });
    expect(h.errors).toEqual([expect.stringContaining('session chạy không memory')]);
  });
});
