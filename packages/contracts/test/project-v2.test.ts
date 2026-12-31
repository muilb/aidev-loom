// T-12-45: contract project Phase 2 của F12 (ràng buộc nhóm, guards.yaml, roles.yaml, ProjectSettingsV2, project.config, guard.test).
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PROJECT_SETTINGS,
  GuardTestOutputSchema,
  GuardsYamlSchema,
  PROJECT_HEALTH_INFO_KEYS,
  DEFAULT_POLICY,
  mergePolicy,
  type PolicyFile,
  ProjectConfigOutputSchema,
  ProjectHealthSchema,
  ProjectSchema,
  ProjectSettingsPatchSchema,
  ProjectSettingsV2Schema,
  ProjectUpdateInputSchema,
  ProjectYamlSchema,
  AppRoleDefinitionSchema,
  RoleDefinitionSchema,
  RoleInstructionsPathSchema,
  RolesYamlSchema,
  TeamConstraintsSchema,
  ENGINE_COMMANDS,
  ENGINE_QUERIES,
  applyProjectSettingsPatch,
  mergeTeamRestrict,
  rolesFromYaml,
  slowGuardLayers,
  teamRestrictFromYaml,
} from '../src/index.ts';

const PID = '01J00000000000000000000000';
const SHA = 'a'.repeat(40);

describe('T-12-45 aidev/project@1 và ràng buộc nhóm', () => {
  it('AC-12-26: restrict.decisions deny ở bản nhóm vẫn áp khi branch local xoá file (hợp, nguồn team)', () => {
    const team = teamRestrictFromYaml(ProjectYamlSchema.parse({ schema: 'aidev/project@1', restrict: { decisions: 'deny' } }));
    const local = teamRestrictFromYaml(null);
    const m = mergeTeamRestrict(team, local);
    expect(m.restrict).toEqual({ decisions: 'deny' });
    expect(m.source).toEqual({ decisions: 'team' });
    const tc = TeamConstraintsSchema.parse({ requires: null, restrict: m.restrict, source: m.source, teamConfigSha: SHA });
    expect(tc.restrict.decisions).toBe('deny');
  });

  it('AC-12-26: local chỉ siết thêm; providers hai bên → giao, nguồn both', () => {
    const team = teamRestrictFromYaml(
      ProjectYamlSchema.parse({ schema: 'aidev/project@1', restrict: { providers: ['claude', 'codex'], allow_unscoped_providers: false } }),
    );
    const local = teamRestrictFromYaml(ProjectYamlSchema.parse({ schema: 'aidev/project@1', restrict: { providers: ['codex'], min_read_scope: 'worktree', memory_proposals: 'deny' } }));
    const m = mergeTeamRestrict(team, local);
    expect(m.restrict).toEqual({ providers: ['codex'], allowUnscopedProviders: false, minReadScope: 'worktree', memoryProposals: 'deny' });
    expect(m.source).toEqual({ providers: 'both', allowUnscopedProviders: 'team', minReadScope: 'local', memoryProposals: 'local' });
    expect(mergeTeamRestrict({ providers: ['a1'] }, { providers: ['b1'] }).restrict.providers).toEqual([]);
    expect(mergeTeamRestrict({}, {})).toEqual({ restrict: {}, source: {} });
  });

  it('AC-12-27: requires ">=99.0" parse được, satisfied false trong TeamConstraints', () => {
    expect(ProjectYamlSchema.parse({ schema: 'aidev/project@1', requires: '>=99.0' }).requires).toBe('>=99.0');
    const tc = TeamConstraintsSchema.parse({ requires: { range: '>=99.0', satisfied: false }, restrict: {}, source: { requires: 'team' }, teamConfigSha: null });
    expect(tc.requires?.satisfied).toBe(false);
  });

  it('project.yaml strict: restrict không nới được (decisions allow, allow_unscoped true), khoá lạ, sai schema', () => {
    const bad = [
      { schema: 'aidev/project@1', restrict: { decisions: 'allow' } },
      { schema: 'aidev/project@1', restrict: { allow_unscoped_providers: true } },
      { schema: 'aidev/project@1', restrict: { min_read_scope: 'unrestricted' } },
      { schema: 'aidev/project@1', extra: 1 },
      { schema: 'aidev/project@2' },
      { schema: 'aidev/project@1', requires: 'rm -rf /' },
    ];
    for (const b of bad) expect(ProjectYamlSchema.safeParse(b).success).toBe(false);
    expect(TeamConstraintsSchema.safeParse({ requires: null, restrict: {}, source: { bogus: 'team' }, teamConfigSha: null }).success).toBe(false);
  });
});

describe('T-12-45 .aidev/guards.yaml và .aidev/roles.yaml', () => {
  it('guards.yaml: argv, timeout ≤ 10, tên không trùng, không có enabled', () => {
    const ok = GuardsYamlSchema.parse({ schema: 'aidev/guards@1', guards: [{ name: 'no-prod', match: { tools: ['Bash'] }, run: ['node', 'g.js'], timeout: 5 }] });
    expect(ok.guards[0]?.mode).toBe('persistent');
    const g = { name: 'a', run: ['x'], timeout: 1 };
    expect(GuardsYamlSchema.safeParse({ schema: 'aidev/guards@1', guards: [g, g] }).success).toBe(false);
    expect(GuardsYamlSchema.safeParse({ schema: 'aidev/guards@1', guards: [{ ...g, timeout: 11 }] }).success).toBe(false);
    expect(GuardsYamlSchema.safeParse({ schema: 'aidev/guards@1', guards: [{ ...g, enabled: true }] }).success).toBe(false);
    expect(GuardsYamlSchema.safeParse({ schema: 'aidev/guards@1', guards: [{ ...g, run: 'x --y' }] }).success).toBe(false);
  });

  it('roles.yaml → RoleDefinition (provider/model, provider trần, on_unavailable)', () => {
    const file = RolesYamlSchema.parse({
      schema: 'aidev/roles@1',
      roles: {
        'security-reviewer': { base: 'reviewer', label: 'Review bảo mật', chain: ['codex/gpt-5', 'claude'], diversity: 'provider', on_unavailable: 'next' },
        'doc-writer': { base: 'implementer', label: 'Viết tài liệu' },
      },
    });
    const roles = rolesFromYaml(file);
    expect(roles).toEqual([
      {
        id: 'security-reviewer',
        base: 'reviewer',
        label: 'Review bảo mật',
        chain: [{ provider: 'codex', model: 'gpt-5' }, { provider: 'claude', model: 'default' }],
        diversity: 'provider',
        onUnavailable: 'next',
      },
      { id: 'doc-writer', base: 'implementer', label: 'Viết tài liệu' },
    ]);
    for (const r of roles) expect(RoleDefinitionSchema.safeParse(r).success).toBe(true);
  });

  it('AC-12-49 (contract): instructions chỉ nhận file .md dưới roles/; giữ nguyên khi đổi sang RoleDefinition; vai trò cấp app không có', () => {
    const ok = (p: string) => RoleInstructionsPathSchema.safeParse(p).success;
    for (const p of ['roles/db-reviewer.md', 'roles/nhóm a/đọc kỹ.md', 'roles/a.b.md']) expect(ok(p), p).toBe(true);
    for (const p of [
      '', 'db.md', 'roles', 'roles/', 'roles/.md', 'roles/a/.md', 'roles/a.txt', 'roles/a.MD', '/roles/a.md', 'C:/roles/a.md', './roles/a.md', 'roles/../a.md', 'roles/./a.md', 'roles//a.md',
      'roles\\a.md', 'roles/..\\a.md', 'workflows/a.md', '.aidev/roles/a.md', 'roles/a\u202e.md', 'roles/a\n.md', `roles/${'x'.repeat(260)}.md`,
    ]) expect(ok(p), JSON.stringify(p)).toBe(false);
    const file = RolesYamlSchema.parse({ schema: 'aidev/roles@1', roles: { db: { base: 'reviewer', label: 'CSDL', instructions: 'roles/db.md' } } });
    const role = { id: 'db', base: 'reviewer', label: 'CSDL', instructions: 'roles/db.md' };
    expect(rolesFromYaml(file)).toEqual([role]);
    expect(RoleDefinitionSchema.parse(role)).toEqual(role);
    expect(AppRoleDefinitionSchema.safeParse(role).error?.issues[0]).toMatchObject({ message: 'instructions_only_in_project', path: ['instructions'] });
    expect(AppRoleDefinitionSchema.safeParse({ ...role, instructions: undefined }).success).toBe(true);
  });

  it('roles: id trùng vai trò gốc, diversity ngoài reviewer, khoá lạ → lỗi', () => {
    const bad = (roles: unknown) => RolesYamlSchema.safeParse({ schema: 'aidev/roles@1', roles }).success;
    expect(bad({ reviewer: { base: 'reviewer', label: 'x' } })).toBe(false);
    expect(bad({ 'my-role': { base: 'implementer', label: 'x', diversity: 'model' } })).toBe(false);
    expect(bad({ 'my-role': { base: 'implementer', label: 'x', onUnavailable: 'next' } })).toBe(false);
    expect(bad({ 'My Role': { base: 'implementer', label: 'x' } })).toBe(false);
    expect(RoleDefinitionSchema.safeParse({ id: 'x-1', base: 'planner', label: '   ' }).success).toBe(false);
    // tên có sẵn của Object.prototype (review #168)
    expect(bad({ constructor: { base: 'implementer', label: 'x' } })).toBe(false);
    expect(RoleDefinitionSchema.safeParse({ id: 'constructor', base: 'planner', label: 'x' }).success).toBe(false);
  });
});

describe('T-12-45 ProjectSettingsV2 và project.update merge-patch', () => {
  it('mặc định hợp lệ; ProjectSchema bắt buộc settings', () => {
    expect(ProjectSettingsV2Schema.parse(DEFAULT_PROJECT_SETTINGS)).toEqual(DEFAULT_PROJECT_SETTINGS);
    expect(DEFAULT_PROJECT_SETTINGS.decisions).toEqual({ mode: 'off', shadow: false });
    expect(DEFAULT_PROJECT_SETTINGS.workflowSuggest).toBe(false);
    expect(ProjectSchema.shape.settings).toBe(ProjectSettingsV2Schema);
  });

  it('namespace slug ≤ 20, sparse tương đối không ..', () => {
    const p = (patch: unknown) => ProjectSettingsPatchSchema.safeParse(patch).success;
    expect(p({ namespace: 'le-ba-mui' })).toBe(true);
    expect(p({ namespace: 'a'.repeat(21) })).toBe(false);
    expect(p({ namespace: 'Bad Name' })).toBe(false);
    expect(p({ namespace: '-x' })).toBe(false);
    expect(p({ sparse: ['packages/core', 'docs'] })).toBe(true);
    expect(p({ sparse: ['../secret'] })).toBe(false);
    expect(p({ sparse: ['/abs'] })).toBe(false);
    expect(p({ sparse: [] })).toBe(false);
    expect(p({ readScope: 'everything' })).toBe(false);
  });

  it('readAllow chỉ nhận đường dẫn tuyệt đối (ổ đĩa, mạng, POSIX) (review #168)', () => {
    const p = (readAllow: string[]) => ProjectSettingsPatchSchema.safeParse({ readAllow }).success;
    expect(p(['D:\\docs', '\\\\nas\\share\\specs', '/srv/docs'])).toBe(true);
    for (const rel of ['docs', '..\\docs', 'D:docs', '\\nas']) expect(p([rel])).toBe(false);
    expect(p(['D:\\a\0b'])).toBe(false);
  });

  it('merge-patch: vắng = giữ, null = về mặc định, roles.<vai trò>: null = bỏ ghi đè', () => {
    const chain = [{ provider: 'claude', model: 'opus' }];
    let s = applyProjectSettingsPatch(DEFAULT_PROJECT_SETTINGS, {
      namespace: 'mui',
      readScope: 'unrestricted',
      readAllow: ['D:\\docs'],
      agents: { roles: { reviewer: { chain }, 'security-reviewer': { chain } } },
      decisions: { mode: 'on' },
    });
    expect(s).toMatchObject({ namespace: 'mui', readScope: 'unrestricted', readAllow: ['D:\\docs'], decisions: { mode: 'on', shadow: false } });
    expect(Object.keys(s.agents.roles)).toEqual(['reviewer', 'security-reviewer']);
    s = applyProjectSettingsPatch(s, { readScope: null, readAllow: null, agents: { roles: { reviewer: null } }, decisions: { shadow: true } });
    expect(s).toMatchObject({ namespace: 'mui', readScope: null, readAllow: [], decisions: { mode: 'on', shadow: true } });
    expect(Object.keys(s.agents.roles)).toEqual(['security-reviewer']);
    s = applyProjectSettingsPatch(s, { agents: null, decisions: null, namespace: null });
    expect(s).toEqual({ ...DEFAULT_PROJECT_SETTINGS, decisions: { mode: 'off', shadow: false } });
    expect(ProjectSettingsV2Schema.safeParse(s).success).toBe(true);
  });

  it('F12 R3b: memory mặc định không ghi đè; merge-patch theo khoá, null = bỏ ghi đè, memory: null = bỏ hết', () => {
    expect(DEFAULT_PROJECT_SETTINGS.memory).toEqual({});
    let s = applyProjectSettingsPatch(DEFAULT_PROJECT_SETTINGS, { memory: { enabled: false, level: 'deep', holdout: 10 } });
    expect(s.memory).toEqual({ enabled: false, level: 'deep', holdout: 10 });
    s = applyProjectSettingsPatch(s, { memory: { level: null, retrieval: { active: 'navigate@1', shadow: [] } } });
    expect(s.memory).toEqual({ enabled: false, holdout: 10, retrieval: { active: 'navigate@1', shadow: [] } });
    expect(applyProjectSettingsPatch(s, { workflowSuggest: true }).memory).toEqual(s.memory);
    expect(applyProjectSettingsPatch(s, { memory: null }).memory).toEqual({});
    expect(ProjectSettingsV2Schema.safeParse(s).success).toBe(true);
  });

  it('F12 R3b: settings.memory strict, cùng miền giá trị với .aidev/memory.yaml', () => {
    const p = (memory: unknown) => ProjectSettingsPatchSchema.safeParse({ memory }).success;
    expect(p({ consolidate: 'off', holdout: 0 })).toBe(true);
    expect(p({ level: 'huge' })).toBe(false);
    expect(p({ holdout: 101 })).toBe(false);
    expect(p({ holdout: 1.5 })).toBe(false);
    expect(p({ retrieval: { active: 'score@1', shadow: ['score@1'] } })).toBe(false);
    expect(p({ wiki: true })).toBe(false);
    expect(p({ types: ['pitfall'] })).toBe(false);
    expect(ProjectSettingsV2Schema.shape.memory.safeParse({ enabled: null }).success).toBe(false);
  });

  it('project.update nhận settings; khoá lạ trong settings → lỗi', () => {
    expect(ProjectUpdateInputSchema.safeParse({ projectId: PID, settings: { workflowSuggest: true } }).success).toBe(true);
    expect(ProjectUpdateInputSchema.safeParse({ projectId: PID, settings: { envAllow: ['X'] } }).success).toBe(false);
    expect(ProjectUpdateInputSchema.safeParse({ projectId: PID, settings: { agents: { roles: { 'Bad Role': { chain: [] } } } } }).success).toBe(false);
  });
});

describe('T-12-45 health, project.config, guard.test', () => {
  it('ProjectHealth có teamConfigDiffers (badge ⓘ)', () => {
    const h = { trustRequired: false, requiresUpdate: false, fetchStale: false, identityMissing: false, teamConfigDiffers: true };
    expect(ProjectHealthSchema.parse(h).teamConfigDiffers).toBe(true);
    expect(PROJECT_HEALTH_INFO_KEYS).toEqual(['teamConfigDiffers']);
    const { teamConfigDiffers: _, ...old } = h;
    expect(ProjectHealthSchema.safeParse(old).success).toBe(false);
  });

  it('AC-12-13: project.config báo file guards.yaml chưa commit; guard project kèm nguồn', () => {
    const out = ProjectConfigOutputSchema.parse({
      teamConstraints: { requires: null, restrict: {}, source: {}, teamConfigSha: null },
      guards: { items: [{ name: 'no-prod', run: ['node', 'g.js'], timeout: 5, mode: 'persistent', source: 'local' }], errors: [] },
      roles: { items: [], errors: [{ file: '.aidev/roles.yaml', path: '/roles/Bad', message: 'id sai' }] },
      files: [{ path: '.aidev/guards.yaml', uncommitted: true }],
    });
    expect(out.files[0]?.uncommitted).toBe(true);
    expect(ENGINE_QUERIES['project.config'].input.safeParse({ projectId: PID }).success).toBe(true);
  });

  it('project.config: policy đang áp và lỗi đọc ràng buộc nhóm; vắng vẫn hợp lệ', () => {
    const base = {
      teamConstraints: { requires: null, restrict: {}, source: {}, teamConfigSha: null },
      guards: { items: [], errors: [] }, roles: { items: [], errors: [] }, files: [],
    };
    const ok = (extra: object) => ProjectConfigOutputSchema.safeParse({ ...base, ...extra }).success;
    expect(ok({})).toBe(true);
    // Hai file đủ trần 200 mục mỗi bên: bản hợp vượt trần của một file nhưng vẫn trả được.
    const side = (p: string): PolicyFile => ({ ...DEFAULT_POLICY, protected_paths: Array.from({ length: 200 }, (_, i) => `${p}/${i}`) });
    const policy = mergePolicy(DEFAULT_POLICY, side('team'), side('local'));
    expect(policy.protected_paths.length).toBeGreaterThan(400);
    expect(ok({ policy, problems: [] })).toBe(true);
    const problem = { source: 'team', file: '.aidev/project.yaml', reason: 'team_ref_missing', message: 'Không đọc được origin/main' };
    expect(ok({ problems: [problem] })).toBe(true);
    expect(ok({ problems: [{ ...problem, reason: 'other' }] })).toBe(false);
    expect(ok({ policy: { ...policy, extra: 1 } })).toBe(false);
  });

  it('guard.test: tầng sau deny là skipped; guard chậm > 300 ms → cảnh báo', () => {
    const out = GuardTestOutputSchema.parse({
      layers: [
        { layer: 'profile', decision: 'allow', ms: 0 },
        { layer: 'sensitive', decision: 'allow', ms: 1 },
        { layer: 'read_scope', decision: 'allow', ms: 1 },
        { layer: 'guard:slow-one', decision: 'allow', ms: 450 },
        { layer: 'guard:fast', decision: 'deny', reason: 'prod', ms: 20 },
        { layer: 'guard:after', decision: 'skipped', ms: 0 },
      ],
      totalMs: 472,
    });
    expect(slowGuardLayers(out)).toEqual(['guard:slow-one']);
    expect(GuardTestOutputSchema.safeParse({ layers: [{ layer: 'guard:Bad Name', decision: 'allow', ms: 1 }], totalMs: 1 }).success).toBe(false);
    expect(GuardTestOutputSchema.safeParse({ layers: [{ layer: 'other', decision: 'allow', ms: 1 }], totalMs: 1 }).success).toBe(false);
    expect(ENGINE_COMMANDS['guard.test'].input.safeParse({ tool: 'Read', input: { file_path: 'C:\\Users\\u\\.ssh\\id_rsa' } }).success).toBe(true);
  });
});
