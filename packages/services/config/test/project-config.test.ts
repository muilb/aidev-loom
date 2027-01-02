import { ProjectConfigOutputSchema } from '@aidev/contracts';
import type { KernelRouter } from '@aidev/kernel';
import { describe, expect, it, vi } from 'vitest';
import { type ConfigDoc, type ConfigGitPort, ConfigIssues, parseRoles, type TeamProjectRef, projectConfig, readProjectGuards, registerConfigHandlers } from '../src/index.ts';

const TEAM = 'a'.repeat(40);
const LOCAL = 'b'.repeat(40);
const project = { path: '/r', remote: 'https://example.invalid/r.git', baseBranch: 'main', lastFetchAt: null };

/** Fixture đặt theo tên ngắn (`origin/main`, `main`); code phải hỏi ref đầy đủ (`refs/remotes/origin/main`, `refs/heads/main`).
 * Hỏi tên ngắn (bị branch / tag local cùng tên che, review #252) → khoá không bao giờ khớp. */
const keyOf = (ref: string): string =>
  ref === 'HEAD' ? ref : ref.startsWith('refs/remotes/') ? ref.slice('refs/remotes/'.length) : ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : `short:${ref}`;

/** Git giả: ref → {sha, file → data}; `files` / `dirty` cho danh sách file và cờ chưa commit. */
function fakeGit(refs: Record<string, { sha: string; docs: Record<string, unknown> }>, files: string[] = [], dirty: string[] = []): ConfigGitPort {
  return {
    async read(_root, ref) {
      const r = refs[keyOf(ref)];
      return r ? { configSha: r.sha, files, documents: [] } : null;
    },
    lastCommit: async () => null,
    teamConfigDiffers: async () => false,
    uncommitted: async () => dirty,
    async readDoc(_root, ref, file): Promise<ConfigDoc | null> {
      const r = refs[keyOf(ref)];
      if (!r) return null;
      return file in r.docs ? { sha: r.sha, present: true, data: r.docs[file] } : { sha: r.sha, present: false };
    },
  };
}

const guard = (name: string, run = ['node', `${name}.js`]) => ({ name, run, timeout: 5 });
const guards = (...g: unknown[]) => ({ '.aidev/guards.yaml': { schema: 'aidev/guards@1', guards: g } });

describe('service-config — .aidev/guards.yaml (loại ràng buộc, F12 R17; T-12-17)', () => {
  it('hợp bản nhóm + commit cấu hình: local chỉ thêm; cùng tên cùng nội dung → both; xoá file ở local không bỏ guard nhóm', async () => {
    const git = fakeGit({
      'origin/main': { sha: TEAM, docs: guards(guard('no-rm'), guard('no-curl')) },
      main: { sha: LOCAL, docs: guards(guard('no-curl'), guard('no-push')) },
    });
    const { items, issues } = await readProjectGuards(git, project);
    expect(items.map((g) => [g.name, g.source])).toEqual([['no-rm', 'team'], ['no-curl', 'both'], ['no-push', 'local']]);
    expect(items[0]).toMatchObject({ mode: 'persistent', timeout: 5 });
    expect(issues.errors).toEqual([]);

    const deleted = fakeGit({ 'origin/main': { sha: TEAM, docs: guards(guard('no-rm')) }, main: { sha: LOCAL, docs: {} } });
    expect((await readProjectGuards(deleted, project)).items.map((g) => g.source)).toEqual(['team']);
  });

  it('cùng tên khác nội dung → giữ bản nhóm, lỗi + problem; mục sai / trùng tên / trường lạ → bỏ mục, lỗi + problem', async () => {
    const git = fakeGit({
      'origin/main': { sha: TEAM, docs: guards(guard('no-rm'), { name: 'bad', run: [] , timeout: 5 }, guard('no-rm', ['x'])) },
      main: { sha: LOCAL, docs: { '.aidev/guards.yaml': { schema: 'aidev/guards@1', guards: [guard('no-rm', ['y'])], extra: 1 } } },
    });
    const { items, issues } = await readProjectGuards(git, project);
    expect(items.map((g) => [g.name, g.source, g.run])).toEqual([['no-rm', 'team', ['node', 'no-rm.js']]]);
    expect(issues.errors.map((e) => e.path)).toEqual(['/guards/1/run', '/guards/2/name', '/extra', '/guards']);
    expect(issues.problems.map((p) => `${p.source} ${p.reason}`)).toEqual(['team invalid', 'team invalid', 'local invalid', 'local invalid']);
  });

  it('02 §3.9b: major lạ ở guards.yaml → problem unsupported_major (chặn project), không áp nửa vời', async () => {
    const git = fakeGit({ 'origin/main': { sha: TEAM, docs: { '.aidev/guards.yaml': { schema: 'aidev/guards@2', guards: [guard('x')] } } } });
    const { items, issues } = await readProjectGuards(git, { ...project, lastFetchAt: 1 });
    expect(items).toEqual([]);
    expect(issues.problems).toEqual([expect.objectContaining({ source: 'team', reason: 'unsupported_major', file: '.aidev/guards.yaml' })]);
    expect(issues.errors[0]?.message).toContain('guards@2');
  });

  it('F12 R2c / 02 §3.9b (T-08-13): origin/<base> vắng → guard nhóm ở origin/<fetchedBase> / origin/HEAD vẫn áp; đã fetch base mà ref mất → team_ref_missing', async () => {
    const team = { sha: TEAM, docs: guards(guard('no-rm')) };
    // Base chỉ có ở local (chưa fetch lần nào), branch local xoá guards.yaml → guard nhóm ở origin/HEAD.
    const never = await readProjectGuards(fakeGit({ HEAD: { sha: LOCAL, docs: {} }, 'origin/HEAD': team, feature: { sha: LOCAL, docs: {} } }), { ...project, baseBranch: 'feature', fetchedBase: null });
    expect(never.items.map((g) => [g.name, g.source])).toEqual([['no-rm', 'team']]);
    expect(never.issues.problems).toEqual([]);
    // Đổi base sang branch chưa fetch → origin/<fetchedBase>.
    const moved = await readProjectGuards(fakeGit({ 'origin/main': team }), { ...project, baseBranch: 'feature', lastFetchAt: 1, fetchedBase: 'main' });
    expect(moved.items.map((g) => g.name)).toEqual(['no-rm']);
    // Đã fetch base mà origin/<base> mất → problem (cổng T-12-18 chặn), không phải lỗi file.
    const gone = await readProjectGuards(fakeGit({ 'origin/HEAD': team }), { ...project, lastFetchAt: 1 });
    expect(gone.items).toEqual([]);
    expect(gone.issues.problems).toEqual([{ source: 'team', file: '.aidev/guards.yaml', reason: 'team_ref_missing', message: 'Không đọc được origin/main' }]);
    expect(gone.issues.errors).toEqual([]);
  });
});

describe('service-config — project.config (Q3 của plan F12, AC-12-13 engine; T-12-17)', () => {
  const roles = {
    schema: 'aidev/roles@1',
    roles: {
      'sec-reviewer': { base: 'reviewer', label: 'Soát bảo mật', chain: ['claude/opus'] },
      'bad-role': { base: 'nope', label: 'x' },
    },
  };

  it('vai trò chỉ đọc ở commit cấu hình (loại chức năng), mục sai bị bỏ; file chưa commit đánh dấu, không có hiệu lực', async () => {
    const git = fakeGit(
      {
        'origin/main': { sha: TEAM, docs: { ...guards(guard('team-only')), '.aidev/roles.yaml': { schema: 'aidev/roles@1', roles: {} } } },
        main: { sha: LOCAL, docs: { '.aidev/roles.yaml': roles } },
      },
      ['.aidev/roles.yaml', '.aidev/memory/a.md', '.aidev/checks.yaml'],
      ['.aidev/guards.yaml', '.aidev/memory/b.md'],
    );
    const out = await projectConfig({ git, project: () => project }, 'p1');
    expect(out.roles.items.map((r) => r.id)).toEqual(['sec-reviewer']);
    expect(out.roles.errors).toEqual([expect.objectContaining({ file: '.aidev/roles.yaml', path: '/roles/bad-role/base' })]);
    // guards.yaml mới ở working tree: chỉ được đánh dấu; guard đang áp chỉ có bản nhóm.
    expect(out.guards.items.map((g) => g.name)).toEqual(['team-only']);
    expect(out.files).toEqual([
      { path: '.aidev/checks.yaml', uncommitted: false },
      { path: '.aidev/guards.yaml', uncommitted: true },
      { path: '.aidev/roles.yaml', uncommitted: false },
    ]);
    expect(out.teamConstraints).toMatchObject({ requires: null, teamConfigSha: TEAM });
  });

  it('T-12-81: trả policy đang áp và lỗi của ba file ràng buộc, mỗi lỗi kèm đúng file và bản; đọc được hết → problems rỗng', async () => {
    const bad = { sha: TEAM, docs: { '.aidev/project.yaml': { schema: 'aidev/project@9' }, '.aidev/policy.yaml': { schema: 'aidev/policy@1', protected_paths: 'x' }, ...guards({ name: 'thiếu run' }) } };
    const ok = { sha: LOCAL, docs: { '.aidev/policy.yaml': { schema: 'aidev/policy@1', protected_paths: ['infra/**'] } } };
    const read = (team: typeof bad | typeof ok) => projectConfig({ git: fakeGit({ 'origin/main': team, main: ok }), project: () => project }, 'p1');
    const out = await read(bad);
    expect(out.problems?.map((p) => [p.source, p.file, p.reason])).toEqual([['team', '.aidev/project.yaml', 'unsupported_major'], ['team', '.aidev/policy.yaml', 'invalid'], ['team', '.aidev/guards.yaml', 'invalid']]);
    expect(out.policy?.protected_paths).toContain('infra/**');
    expect(ProjectConfigOutputSchema.safeParse(out).success).toBe(true);
    expect((await read(ok)).problems).toEqual([]);
    // Quá nhiều guard sai cũng không vượt trần và không che lỗi của hai file kia.
    const many = await read({ sha: TEAM, docs: { ...bad.docs, ...guards(...Array.from({ length: 64 }, (_, i) => ({ name: `sai ${i}` }))) } });
    expect(ProjectConfigOutputSchema.safeParse(many).success).toBe(true);
    expect(many.problems?.slice(0, 2).map((p) => p.file)).toEqual(['.aidev/project.yaml', '.aidev/policy.yaml']);
  });

  it('roles.yaml major lạ → bỏ cả file với lỗi "cần aidev hỗ trợ"; project không có → not_found', async () => {
    const git = fakeGit({ 'origin/main': { sha: TEAM, docs: { '.aidev/roles.yaml': { schema: 'aidev/roles@9', roles: {} } } } });
    const out = await projectConfig({ git, project: () => ({ ...project, lastFetchAt: 1 }) }, 'p1');
    expect(out.roles).toEqual({ items: [], errors: [{ file: '.aidev/roles.yaml', path: '/schema', message: 'Cần aidev hỗ trợ roles@9' }] });
    await expect(projectConfig({ git, project: () => undefined }, 'p2')).rejects.toMatchObject({ error: { code: 'not_found' } });
  });

  it('Q7 của plan F12: roles.yaml cũ (nhãn chuỗi) và mới ({vi, ja}) cùng đọc được; chỉ JA cũng được; nhãn object rỗng → bỏ mục đó', async () => {
    const doc = {
      schema: 'aidev/roles@1',
      roles: {
        tester: { base: 'implementer', label: 'Viết test' },
        'db-reviewer': { base: 'reviewer', label: { vi: 'Review CSDL', ja: 'DBレビュー' } },
        'ja-only': { base: 'reviewer', label: { ja: 'レビュー' } },
        empty: { base: 'reviewer', label: {} },
      },
    };
    const git = fakeGit({ 'origin/main': { sha: TEAM, docs: { '.aidev/roles.yaml': doc } } });
    const out = await projectConfig({ git, project: () => ({ ...project, lastFetchAt: 1 }) }, 'p1');
    expect(out.roles.items.map((r) => [r.id, r.label])).toEqual([
      ['tester', 'Viết test'],
      ['db-reviewer', { vi: 'Review CSDL', ja: 'DBレビュー' }],
      ['ja-only', { ja: 'レビュー' }],
    ]);
    expect(out.roles.errors).toEqual([expect.objectContaining({ file: '.aidev/roles.yaml', path: expect.stringMatching(/^\/roles\/empty\/label/) })]);
  });

  it('AC-12-49: instructions khai sai → lỗi chỉ đúng mục, vai trò khác vẫn đọc được; mục sai bất kỳ mà có khai instructions đều vào rejected', () => {
    const issues = new ConfigIssues();
    const role = { base: 'reviewer', label: 'x' };
    const many = Object.fromEntries(Array.from({ length: 47 }, (_, i) => [`r${i}`, role]));
    const { items, rejected } = parseRoles({ sha: TEAM, present: true, data: { schema: 'aidev/roles@1', roles: {
      tot: { ...role, instructions: 'roles/tot.md' }, 'sai-file': { ...role, instructions: '../x.md' }, 'sai-chuoi': { ...role, chain: [], instructions: 'roles/a.md' }, 'khong-khai': { ...role, chain: [] },
      ...many, 'thu-52': { ...role, instructions: 'roles/a.md' },
    } } }, issues);
    expect(items.slice(0, 2)).toEqual([{ id: 'tot', ...role, instructions: 'roles/tot.md' }, { id: 'r0', ...role }]);
    expect(rejected).toEqual(['sai-file', 'sai-chuoi', 'thu-52']);
    expect(issues.errors.map((e) => e.path)).toEqual(['/roles/sai-file/instructions', '/roles/sai-chuoi/chain', '/roles/khong-khai/chain', '/roles']);
  });

  it.each<[string, unknown, true | undefined]>([
    ['YAML hỏng', undefined, true], ['schema mới hơn app', { schema: 'aidev/roles@9', roles: {} }, true], ['roles không phải bảng', { schema: 'aidev/roles@1', roles: [] }, true],
    ['một mục sai', { schema: 'aidev/roles@1', roles: { x: {} } }, undefined],
  ])('T-12-67: %s → unreadable: %s', (_n, data, want) => {
    expect(parseRoles({ sha: TEAM, present: true, data }, new ConfigIssues()).unreadable).toBe(want);
  });

  it('T-12-67: không có file → không phải lỗi', () => {
    expect(parseRoles({ sha: TEAM, present: false, data: undefined }, new ConfigIssues())).toEqual({ items: [], rejected: [] });
  });

  it('registerConfigHandlers: không có cổng → không đăng ký; có cổng → project.config', () => {
    const router = { services: {}, handle: vi.fn(), publish: vi.fn() } as unknown as KernelRouter;
    registerConfigHandlers(router);
    expect(router.handle).not.toHaveBeenCalled();
    registerConfigHandlers(router, { git: fakeGit({}), project: () => undefined });
    expect(vi.mocked(router.handle).mock.calls.map((c) => c[0])).toEqual(['project.config']);
  });
});

describe('service-config — `pr` của project.config (F10 R6b, R6e, §6; T-10-25)', () => {
  const at = (pr: unknown, extra: object = {}) => ({ '.aidev/project.yaml': { schema: 'aidev/project@1', pr, ...extra } });
  const prOf = async (docs: Record<string, unknown>, over: Partial<TeamProjectRef> = {}, team: Record<string, unknown> = {}) =>
    (await projectConfig({ git: fakeGit({ 'origin/main': { sha: TEAM, docs: team }, main: { sha: LOCAL, docs } }), project: () => ({ ...project, ...over }) }, 'p')).pr;

  it('AC-10-22, 27: không khai báo → đoán host theo remote; GitHub thử gh, host khác mở link', async () => {
    expect(await prOf({})).toEqual({ host: 'auto', resolvedHost: 'github', method: 'gh' });
    expect(await prOf(at(undefined), { remote: 'git@bitbucket.org:team/app.git' })).toEqual({ host: 'auto', resolvedHost: 'bitbucket', method: 'link' });
    expect(await prOf({}, { remote: null })).toEqual({ host: 'auto', resolvedHost: null, method: 'link' });
  });

  it('AC-10-26: có pr.create → cách tạo là lệnh, trả đúng như khai báo', async () => {
    const create = ['glab', 'mr', 'create', '--title={title}'];
    expect(await prOf(at({ host: 'gitlab', create }))).toEqual({ host: 'gitlab', resolvedHost: 'gitlab', method: 'command', create });
    // R6: lệnh của project đứng trước `gh`, kể cả khi remote là GitHub.
    expect(await prOf(at({ create }))).toEqual({ host: 'auto', resolvedHost: 'github', method: 'command', create });
  });

  it('AC-10-68: pr.env → tên kèm có hay chưa có trên máy, không có giá trị; không biết thì coi như chưa có', async () => {
    const docs = { '.aidev/project.yaml': { schema: 'aidev/project@1', pr: { create: ['glab'], env: ['GITLAB_TOKEN', 'CI_JOB'] } } };
    const git = fakeGit({ 'origin/main': { sha: TEAM, docs: {} }, main: { sha: LOCAL, docs } });
    const read = async (envPresent?: (name: string) => boolean) => (await projectConfig({ git, project: () => project, envPresent }, 'p')).pr?.env;
    expect(await read((n) => n === 'GITLAB_TOKEN')).toEqual([{ name: 'GITLAB_TOKEN', present: true }, { name: 'CI_JOB', present: false }]);
    expect(await read()).toEqual([{ name: 'GITLAB_TOKEN', present: false }, { name: 'CI_JOB', present: false }]);
  });

  it('không phải ràng buộc: lấy nguyên khối ở commit cấu hình, không hợp với bản nhóm', async () => {
    expect(await prOf(at({ host: 'other' }), {}, at({ host: 'gitlab', create: ['glab'] }))).toEqual({ host: 'other', resolvedHost: 'other', method: 'link' });
    expect((await prOf({}, {}, at({ host: 'gitlab' })))?.host).toBe('auto');
    // Commit cấu hình chính là bản nhóm.
    expect((await prOf({}, { lastFetchAt: 1 }, at({ host: 'gitlab' })))?.host).toBe('gitlab');
  });

  it('AC-10-28: project.yaml sai schema → không có pr, vì session không tạo được', async () => {
    expect(await prOf(at({ create: ['glab', '{title}'] }))).toBeUndefined();
  });
});
