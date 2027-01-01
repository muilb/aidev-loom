import { describe, expect, it } from 'vitest';
import { TeamConstraintsSchema } from '@aidev/contracts';
import {
  type ConfigDoc, type ConfigGitPort, configHealthOf, createTeamConstraints, PROJECT_YAML, readTeamConstraints, satisfiesRange, settingsConflicts,
} from '../src/index.ts';

const TEAM = 'a'.repeat(40);
const LOCAL = 'b'.repeat(40);

/** Fixture đặt theo tên ngắn (`origin/main`, `main`); code phải hỏi ref đầy đủ (`refs/remotes/origin/main`, `refs/heads/main`).
 * Hỏi tên ngắn (bị branch / tag local cùng tên che, review #252) → khoá không bao giờ khớp. */
const keyOf = (ref: string): string =>
  ref === 'HEAD' ? ref : ref.startsWith('refs/remotes/') ? ref.slice('refs/remotes/'.length) : ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : `short:${ref}`;

/** Git giả: ref → {sha, file → data}. */
function fakeGit(refs: Record<string, { sha: string; doc?: unknown }>, treeDiffers = true): ConfigGitPort & { reads: string[]; compared: string[] } {
  const reads: string[] = [];
  const compared: string[] = [];
  return {
    reads,
    compared,
    async teamConfigDiffers(_root, teamSha, sha) {
      compared.push(`${teamSha}@${sha}`);
      return treeDiffers;
    },
    read: async () => null,
    lastCommit: async () => null,
    uncommitted: async () => [],
    async readDoc(_root, ref, file): Promise<ConfigDoc | null> {
      reads.push(`${keyOf(ref)}:${file}`);
      const r = refs[keyOf(ref)];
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
      localDiffers: true,
      pr: {},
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
      expect.objectContaining({ source: 'team', reason: 'team_ref_missing', message: 'Không đọc được origin/main' }),
    ]);
    // Chưa fetch lần nào (đăng ký khi fetch lỗi) → chưa có bản nhóm, không phải lỗi.
    expect((await readTeamConstraints(git, { ...project, lastFetchAt: null })).problems).toEqual([]);
  });

  it('AC-12-26 / F12 R2c (review #216): base đổi sang branch chưa có trên origin → áp bản nhóm origin/<fetchedBase>, không coi như không ràng buộc', async () => {
    const git = fakeGit({ 'origin/main': { sha: TEAM, doc: doc({ decisions: 'deny' }) } });
    const moved = { ...project, baseBranch: 'feature', fetchedBase: 'main' };
    const r = await readTeamConstraints(git, moved);
    expect(r.problems).toEqual([]);
    expect(r.constraints).toMatchObject({ restrict: { decisions: 'deny' }, teamConfigSha: TEAM });
    expect(git.reads).toEqual(['origin/feature:.aidev/project.yaml', 'origin/feature:.aidev/project.yaml', 'origin/main:.aidev/project.yaml']);
    // origin/<base mới> có → base mới quyết định, không đọc bản cũ.
    const both = fakeGit({ 'origin/main': { sha: TEAM, doc: doc({ decisions: 'deny' }) }, 'origin/feature': { sha: LOCAL } });
    expect((await readTeamConstraints(both, moved)).constraints).toMatchObject({ restrict: {}, teamConfigSha: LOCAL });
    expect(both.reads).not.toContain('origin/main:.aidev/project.yaml');
  });

  it('AC-12-26 / F12 R2c (review #252): chưa fetch được lần nào, base là branch chỉ có ở local → áp bản nhóm origin/HEAD', async () => {
    const deny = { sha: TEAM, doc: doc({ decisions: 'deny' }) };
    const neverFetched = { ...project, baseBranch: 'feature', lastFetchAt: null, fetchedBase: null };
    // Branch local `feature` xoá file: chỉ còn bản nhóm ở branch mặc định của remote.
    const git = fakeGit({ 'origin/main': deny, 'origin/HEAD': deny, feature: { sha: LOCAL } });
    const r = await readTeamConstraints(git, neverFetched);
    expect(r.problems).toEqual([]);
    expect(r.constraints).toMatchObject({ restrict: { decisions: 'deny' }, source: { decisions: 'team' }, teamConfigSha: TEAM });
    expect(git.reads).toContain('origin/HEAD:.aidev/project.yaml');
    // Đã fetch base cũ mà origin/<fetchedBase> cũng vắng → vẫn thử origin/HEAD sau cùng.
    const gone = fakeGit({ 'origin/HEAD': deny, feature: { sha: LOCAL } });
    const moved = await readTeamConstraints(gone, { ...project, baseBranch: 'feature', fetchedBase: 'old' });
    expect(moved.constraints).toMatchObject({ restrict: { decisions: 'deny' }, teamConfigSha: TEAM });
    expect(gone.reads.filter((x) => x.startsWith('origin/'))).toEqual(['origin/feature:.aidev/project.yaml', 'origin/feature:.aidev/project.yaml', 'origin/old:.aidev/project.yaml', 'origin/HEAD:.aidev/project.yaml']);
    // origin/<base> có → không đọc origin/HEAD.
    const own = fakeGit({ 'origin/HEAD': deny, 'origin/feature': { sha: LOCAL } });
    expect((await readTeamConstraints(own, neverFetched)).constraints).toMatchObject({ restrict: {}, teamConfigSha: LOCAL });
    expect(own.reads).not.toContain('origin/HEAD:.aidev/project.yaml');
  });

  it('không file nào → không ràng buộc', async () => {
    const git = fakeGit({ 'origin/main': { sha: TEAM } });
    expect(await readTeamConstraints(git, project)).toEqual({
      constraints: { requires: null, restrict: {}, source: {}, teamConfigSha: TEAM },
      problems: [],
      localDiffers: false,
      pr: {},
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
    const agents = { roles: { implementer: { chain: [{ provider: 'codex', model: 'm' }] }, reviewer: { chain: [{ provider: 'claude', model: 'm' }] } } };
    expect(settingsConflicts({ ...s, agents }, { providers: ['claude'] })).toEqual(['agents.roles.implementer']);
    expect(settingsConflicts({ ...s, agents }, { providers: [] })).toEqual(['agents.roles.implementer', 'agents.roles.reviewer']);
    expect(settingsConflicts({ ...s, agents }, {})).toEqual([]);
  });
});

describe('service-config — requires và sức khoẻ (F12 R22, AC-12-27 engine; T-12-44)', () => {
  const both = (team: unknown, local: unknown) => fakeGit({ 'origin/main': { sha: TEAM, doc: team }, main: { sha: LOCAL, doc: local } });
  const unfetched = { ...project, lastFetchAt: null };

  it('AC-12-27: requires ">=99.0" → không thoả → requiresUpdate, chỉ project đó', async () => {
    const git = fakeGit({ 'origin/main': { sha: TEAM, doc: { schema: 'aidev/project@1', requires: '>=99.0' } } });
    const svc = createTeamConstraints({
      git, appVersion: '2.1.0', project: (id) => (id === 'p1' ? project : id === 'p2' ? { ...project, path: '/other' } : undefined),
    });
    const read = await svc.teamConstraints('p1');
    expect(read?.constraints.requires).toEqual({ range: '>=99.0', satisfied: false });
    expect(read?.constraints.source).toEqual({ requires: 'team' });
    expect(await svc.configHealth('p1')).toEqual({ requiresUpdate: true, teamConfigDiffers: false, teamRefMissing: false });
    expect(await svc.configHealth('missing')).toBeNull();

    const ok = createTeamConstraints({ git: fakeGit({ 'origin/main': { sha: TEAM, doc: { schema: 'aidev/project@1', requires: '>=2.1' } } }), appVersion: '2.1.0', project: () => project });
    expect(await ok.configHealth('p')).toEqual({ requiresUpdate: false, teamConfigDiffers: false, teamRefMissing: false });
  });

  it('hai bản cùng khai → phải thoả cả hai; chuỗi range là dải tương đương (nhân các bộ ||); nguồn both', async () => {
    const git = both({ schema: 'aidev/project@1', requires: '>=2.0' }, { schema: 'aidev/project@1', requires: '<2.1 || >=3' });
    const read = await readTeamConstraints(git, unfetched, '2.5.0');
    expect(read.constraints.requires).toEqual({ range: '>=2.0 <2.1 || >=2.0 >=3', satisfied: false });
    // Ví dụ review #214: nối bằng dấu cách cho ">=99 <1 || >=2" (2.1.0 thoả) trong khi thật ra không thoả.
    const odd = await readTeamConstraints(both({ schema: 'aidev/project@1', requires: '>=99' }, { schema: 'aidev/project@1', requires: '<1 || >=2' }), unfetched, '2.1.0');
    expect(odd.constraints.requires).toEqual({ range: '>=99 <1 || >=99 >=2', satisfied: false });
    // Hai dải 64 ký tự nhiều bộ `||`: chuỗi nhân ra quá 130 (giới hạn contracts) → hai dải cách nhau bởi "; ".
    const long = `${'1.2.3 - 2.3.4 || '.repeat(3)}>=9.9.9 <10.0.0`.slice(0, 64).trim();
    const wide = await readTeamConstraints(both({ schema: 'aidev/project@1', requires: long }, { schema: 'aidev/project@1', requires: long }), unfetched, '2.1.0');
    expect(wide.constraints.requires?.range).toBe(`${long}; ${long}`);
    expect(TeamConstraintsSchema.safeParse(wide.constraints).success).toBe(true);
    expect(TeamConstraintsSchema.safeParse(read.constraints).success).toBe(true);
    for (const v of ['0.5.0', '2.1.0', '99.0.0', '100.1.0']) {
      expect(satisfiesRange(v, odd.constraints.requires?.range ?? ''), v).toBe(satisfiesRange(v, '>=99') && satisfiesRange(v, '<1 || >=2'));
    }
    expect(read.constraints.source.requires).toBe('both');
    expect((await readTeamConstraints(git, unfetched, '3.1.0')).constraints.requires?.satisfied).toBe(true);
  });

  it('major lạ ở file ràng buộc → requiresUpdate; sai schema hay requires không hiểu → chỉ problems (cổng T-12-18 chặn)', async () => {
    const major = await readTeamConstraints(both({ schema: 'aidev/project@2' }, undefined), unfetched, '2.1.0');
    expect(configHealthOf(major).requiresUpdate).toBe(true);
    const invalid = await readTeamConstraints(both({ schema: 'aidev/project@1', bogus: 1 }, undefined), unfetched, '2.1.0');
    expect(configHealthOf(invalid).requiresUpdate).toBe(false);
    expect(invalid.problems[0]?.reason).toBe('invalid');
    const badRange = await readTeamConstraints(both({ schema: 'aidev/project@1', requires: '>=abc' }, undefined), unfetched, '2.1.0');
    expect(badRange.problems[0]).toMatchObject({ reason: 'invalid', source: 'team' });
    expect(badRange.constraints.requires).toEqual({ range: '>=abc', satisfied: false });
  });

  it('AC-12-27, 02 §12.1 (T-10-33): file có khoá bản app này chưa biết và `requires` không thoả → báo cần cập nhật app, vẫn chặn', async () => {
    const next = { schema: 'aidev/project@1', requires: '>=3.0', bogus: { a: 1 } };
    const v1 = { schema: 'aidev/project@1' };
    for (const [git, source] of [[both(next, v1), 'team'], [both(v1, next), 'local']] as const) {
      const read = await readTeamConstraints(git, unfetched, '2.1.0');
      expect(read.constraints.requires).toEqual({ range: '>=3.0', satisfied: false });
      expect(read.constraints.source.requires).toBe(source);
      expect(read.problems).toEqual([{ source, file: PROJECT_YAML, reason: 'unsupported_major', message: 'Cần aidev >=3.0' }]);
      expect(configHealthOf(read).requiresUpdate).toBe(true);
    }
    // Bản kia khai dải thoả được thì vẫn phải thoả cả hai.
    const two = await readTeamConstraints(both(next, { schema: 'aidev/project@1', requires: '>=2.0' }), unfetched, '2.1.0');
    expect(two.constraints.requires).toEqual({ range: '>=3.0 >=2.0', satisfied: false });
  });

  it('T-10-33: `requires` thoả, dải không hiểu, sai kiểu hoặc thiếu `schema` → vẫn là lỗi của file, không bảo cập nhật app', async () => {
    const S = 'aidev/project@1';
    const docs = [{ schema: S, requires: '>=2.0', bogus: 1 }, { schema: S, requires: '>=abc', bogus: 1 }, { schema: S, requires: 3 }, { requires: '>=3.0' }];
    for (const d of docs) {
      const read = await readTeamConstraints(both(d, undefined), unfetched, '2.1.0');
      expect(read.problems[0]?.reason, JSON.stringify(d)).toBe('invalid');
      expect(read.problems[0]?.message, JSON.stringify(d)).not.toContain('Cần aidev');
      expect(configHealthOf(read).requiresUpdate, JSON.stringify(d)).toBe(false);
    }
  });

  it('teamConfigDiffers: hai commit khác nhau → so cả .aidev/ với commit bản nhóm (tree hash); cùng commit / không remote → không so', async () => {
    const a = { schema: 'aidev/project@1' };
    const diff = both(a, a);
    expect((await readTeamConstraints(diff, unfetched, '2.1.0')).localDiffers).toBe(true);
    expect(diff.compared).toEqual([`${TEAM}@${LOCAL}`]);
    const same = fakeGit({ 'origin/main': { sha: TEAM, doc: a }, main: { sha: LOCAL, doc: a } }, false);
    expect((await readTeamConstraints(same, unfetched, '2.1.0')).localDiffers).toBe(false);
    const fetched = fakeGit({ 'origin/main': { sha: TEAM, doc: a } });
    expect((await readTeamConstraints(fetched, project, '2.1.0')).localDiffers).toBe(false);
    const skip = fakeGit({ 'origin/main': { sha: TEAM, doc: { schema: 'aidev/project@1' } }, main: { sha: LOCAL, doc: { schema: 'aidev/project@1' } } });
    expect((await readTeamConstraints(skip, unfetched, '2.1.0', { compareLocal: false })).localDiffers).toBe(false);
    expect(skip.compared).toEqual([]);
    expect(fetched.compared).toEqual([]);
  });

  it('F12 R22 / 02 §3.9 (review #252): bản nhóm dự phòng (origin/HEAD) → nhãn "cấu hình khác bản nhóm" so với đúng commit đã áp', async () => {
    const a = { schema: 'aidev/project@1' };
    // Base `feature` chỉ có ở local, chưa fetch lần nào: bản nhóm là origin/HEAD, commit cấu hình là branch local `feature`.
    const git = fakeGit({ HEAD: { sha: 'c'.repeat(40) }, 'origin/HEAD': { sha: TEAM, doc: a }, feature: { sha: LOCAL, doc: a } });
    const out = await readTeamConstraints(git, { ...project, baseBranch: 'feature', lastFetchAt: null }, '2.1.0');
    expect(out.constraints.teamConfigSha).toBe(TEAM);
    expect(out.localDiffers).toBe(true);
    expect(git.compared).toEqual([`${TEAM}@${LOCAL}`]);
  });
});
