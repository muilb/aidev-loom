import { describe, expect, it } from 'vitest';
import { type ConfigDoc, type ConfigGitPort, createTeamConstraints, readTeamConstraints, settingsConflicts } from '../src/index.ts';

const TEAM = 'a'.repeat(40);
const LOCAL = 'b'.repeat(40);

/** Git giả: ref → {sha, file → data}. */
function fakeGit(refs: Record<string, { sha: string; doc?: unknown }>): ConfigGitPort & { reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    read: async () => null,
    lastCommit: async () => null,
    async readDoc(_root, ref, file): Promise<ConfigDoc | null> {
      reads.push(`${ref}:${file}`);
      const r = refs[ref];
      if (!r) return null;
      return r.doc === undefined ? { sha: r.sha, present: false } : { sha: r.sha, present: true, data: r.doc };
    },
  };
}

const project = { path: '/r', remote: 'https://example.invalid/r.git', baseBranch: 'main', lastFetchAt: 1 };
const doc = (restrict: Record<string, unknown>) => ({ schema: 'aidev/project@1', restrict });

describe('service-config — ràng buộc nhóm .aidev/project.yaml (F12 R2c, 02 §12.1; T-12-16)', () => {
  it('AC-12-26 (engine): origin/main có restrict.decisions: deny, branch local xoá file → ràng buộc vẫn áp, nguồn team', async () => {
    const git = fakeGit({ 'origin/main': { sha: TEAM, doc: doc({ decisions: 'deny' }) }, main: { sha: LOCAL } });
    const out = await readTeamConstraints(git, { ...project, lastFetchAt: null });
    expect(out).toEqual({
      constraints: { requires: null, restrict: { decisions: 'deny' }, source: { decisions: 'team' }, teamConfigSha: TEAM },
      problems: [],
    });
    expect(git.reads.sort()).toEqual(['main:.aidev/project.yaml', 'origin/main:.aidev/project.yaml']);
  });

  it('local chỉ siết thêm: hợp mục hai bên, providers lấy giao, nguồn từng mục', async () => {
    const git = fakeGit({
      'origin/main': { sha: TEAM, doc: doc({ providers: ['claude', 'codex'], allow_unscoped_providers: false }) },
      main: { sha: LOCAL, doc: doc({ providers: ['claude'], min_read_scope: 'worktree', allow_unscoped_providers: false }) },
    });
    const { constraints } = await readTeamConstraints(git, { ...project, lastFetchAt: null });
    expect(constraints.restrict).toEqual({ providers: ['claude'], minReadScope: 'worktree', allowUnscopedProviders: false });
    expect(constraints.source).toEqual({ providers: 'both', minReadScope: 'local', allowUnscopedProviders: 'both' });
  });

  it('commit cấu hình chính là origin/<base> → một nguồn (team), không tính "cả hai"', async () => {
    const git = fakeGit({ 'origin/main': { sha: TEAM, doc: doc({ memory_proposals: 'deny' }) } });
    const { constraints } = await readTeamConstraints(git, project);
    expect(constraints.source).toEqual({ memoryProposals: 'team' });
  });

  it('không có remote → không có bản nhóm (teamConfigSha null), chỉ đọc commit cấu hình', async () => {
    const git = fakeGit({ HEAD: { sha: LOCAL, doc: doc({ decisions: 'deny' }) } });
    const out = await readTeamConstraints(git, { path: '/r', remote: null, baseBranch: null, lastFetchAt: null });
    expect(out.constraints).toMatchObject({ restrict: { decisions: 'deny' }, source: { decisions: 'local' }, teamConfigSha: null });
    expect(git.reads).toEqual(['HEAD:.aidev/project.yaml']);
  });

  it('02 §3.9b: major lạ / sai schema / YAML hỏng → problems (chặn tạo session ở T-12-18), không âm thầm bỏ qua', async () => {
    const git = fakeGit({
      'origin/main': { sha: TEAM, doc: { schema: 'aidev/project@2', restrict: { decisions: 'deny' } } },
      main: { sha: LOCAL, doc: { schema: 'aidev/project@1', restrict: { decisions: 'allow' } } },
    });
    const out = await readTeamConstraints(git, { ...project, lastFetchAt: null });
    expect(out.problems.map((p) => `${p.source} ${p.reason}`)).toEqual(['team unsupported_major', 'local invalid']);
    expect(out.problems[0]?.message).toContain('project@2');

    const broken = fakeGit({ 'origin/main': { sha: TEAM, doc: null }, main: { sha: LOCAL } });
    expect((await readTeamConstraints(broken, { ...project, lastFetchAt: null })).problems).toEqual([
      expect.objectContaining({ source: 'team', reason: 'invalid', file: '.aidev/project.yaml' }),
    ]);
  });

  it('đã fetch được base mà origin/<base> không còn (ref bị xoá) → problems, không coi như không có ràng buộc', async () => {
    const git = fakeGit({ main: { sha: LOCAL } });
    expect((await readTeamConstraints(git, project)).problems).toEqual([
      expect.objectContaining({ source: 'team', reason: 'invalid', message: 'Không đọc được origin/main' }),
    ]);
    // Chưa fetch lần nào (đăng ký khi fetch lỗi) → chưa có bản nhóm, không phải lỗi.
    expect((await readTeamConstraints(git, { ...project, lastFetchAt: null })).problems).toEqual([]);
  });

  it('không file nào → không ràng buộc', async () => {
    const git = fakeGit({ 'origin/main': { sha: TEAM } });
    expect(await readTeamConstraints(git, project)).toEqual({
      constraints: { requires: null, restrict: {}, source: {}, teamConfigSha: TEAM },
      problems: [],
    });
  });

  it('createTeamConstraints: project không có → null; có → đọc theo project', async () => {
    const svc = createTeamConstraints({ git: fakeGit({ 'origin/main': { sha: TEAM } }), project: (id) => (id === 'p1' ? project : undefined) });
    expect(await svc.teamConstraints('p2')).toBeNull();
    expect((await svc.teamConstraints('p1'))?.constraints.teamConfigSha).toBe(TEAM);
  });

  it('settingsConflicts: giá trị project mâu thuẫn ràng buộc; readScope null (theo app) không tính', () => {
    const s = { decisions: { mode: 'on' as const, shadow: false }, readScope: 'unrestricted' as const, allowUnscopedProviders: true };
    expect(settingsConflicts(s, { decisions: 'deny', minReadScope: 'worktree', allowUnscopedProviders: false }))
      .toEqual(['decisions.mode', 'readScope', 'allowUnscopedProviders']);
    expect(settingsConflicts({ ...s, readScope: null }, { minReadScope: 'worktree' })).toEqual([]);
    expect(settingsConflicts(s, {})).toEqual([]);
  });
});
