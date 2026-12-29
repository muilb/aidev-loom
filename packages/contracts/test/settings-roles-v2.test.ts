// T-12-46: contract cài đặt và vai trò Phase 2 của F12 (budget, settings_changed, phần F12 của nhóm decisions và
// decisions.status, role.save / role.remove / roles.list, danh sách chỉ đọc).
import { describe, expect, it } from 'vitest';
import {
  APP_BUDGET_CAP,
  SESSION_BUDGET_HARD_CAP,
  AppSettingsSchema,
  BUILTIN_SENSITIVE_PATTERNS,
  DEFAULT_POLICY,
  IsolationStatusSchema,
  BUILTIN_DECISION_POINTS,
  BudgetSettingsSchema,
  DEFAULT_CHAT_BUDGET,
  DEFAULT_DECISIONS_APP_SETTINGS,
  DEFAULT_DECISION_KEY_ENV,
  DECISION_CALLS_PER_SESSION,
  DecisionsAppSettingsSchema,
  DecisionsStatusSchema,
  ENGINE_COMMANDS,
  ENGINE_QUERIES,
  RoleListItemSchema,
  RolesListOutputSchema,
  SettingsChangedPayloadSchema,
  domainEventPayloadSchema,
  SettingsPatchSchema,
  TREE_BUDGET_CAP,
} from '../src/index.ts';

const PID = '01J00000000000000000000000';
const defaultBudget = { chat: { ...DEFAULT_CHAT_BUDGET }, session: { ...APP_BUDGET_CAP }, tree: { ...TREE_BUDGET_CAP } };

describe('T-12-46 budget (F12 R9)', () => {
  it('mặc định 02 §14.2 hợp lệ; mặc định ≤ trần, trần ≤ trần app', () => {
    expect(BudgetSettingsSchema.safeParse(defaultBudget).success).toBe(true);
    const ok = (b: object) => BudgetSettingsSchema.safeParse({ ...defaultBudget, ...b }).success;
    expect(ok({ chat: { tokens: 500_000, turns: 60, minutes: 30 } })).toBe(true);
    // chat vượt trần session (token, lượt, phút)
    expect(ok({ chat: { tokens: APP_BUDGET_CAP.tokens + 1, turns: 1, minutes: null } })).toBe(false);
    expect(ok({ chat: { tokens: 1, turns: APP_BUDGET_CAP.turns + 1, minutes: null } })).toBe(false);
    expect(ok({ chat: { tokens: 1, turns: 1, minutes: APP_BUDGET_CAP.minutes + 1 } })).toBe(false);
    // trần session hạ xuống → mặc định chat phải theo
    expect(ok({ session: { tokens: 100_000, turns: 40, minutes: 60 } })).toBe(false);
    expect(ok({ session: { tokens: 300_000, turns: 40, minutes: 60 } })).toBe(true);
    // session không vượt trần app; tree không vượt trần cây, không nhỏ hơn trần một session
    expect(ok({ session: { ...APP_BUDGET_CAP } })).toBe(true);
    expect(ok({ session: { ...APP_BUDGET_CAP, minutes: null } })).toBe(false);
    expect(ok({ session: { ...APP_BUDGET_CAP, minutes: APP_BUDGET_CAP.minutes + 1 } })).toBe(false);
    expect(ok({ tree: { tokens: TREE_BUDGET_CAP.tokens + 1, turns: 10 } })).toBe(false);
    expect(ok({ tree: { tokens: APP_BUDGET_CAP.tokens - 1, turns: APP_BUDGET_CAP.turns } })).toBe(false);
  });

  it('trần session nâng được tới trần cứng 10 000 000 token / 240 phút / 200 lượt (02 §14.2, Owner chốt 2026-12-16)', () => {
    const ok = (b: object) => BudgetSettingsSchema.safeParse({ ...defaultBudget, ...b }).success;
    expect(SESSION_BUDGET_HARD_CAP).toEqual({ tokens: 10_000_000, turns: 200, minutes: 240 });
    expect(ok({ session: { ...SESSION_BUDGET_HARD_CAP } })).toBe(true);
    expect(ok({ session: { ...SESSION_BUDGET_HARD_CAP, tokens: SESSION_BUDGET_HARD_CAP.tokens + 1 } })).toBe(false);
    expect(ok({ session: { ...SESSION_BUDGET_HARD_CAP, turns: SESSION_BUDGET_HARD_CAP.turns + 1 } })).toBe(false);
    expect(ok({ session: { ...SESSION_BUDGET_HARD_CAP, minutes: SESSION_BUDGET_HARD_CAP.minutes + 1 } })).toBe(false);
    // mặc định chat được nâng theo trần session mới
    expect(ok({ session: { ...SESSION_BUDGET_HARD_CAP }, chat: { tokens: 5_000_000, turns: 40, minutes: null } })).toBe(true);
    // trần cây vẫn không nhỏ hơn trần session
    expect(ok({ session: { ...SESSION_BUDGET_HARD_CAP }, tree: { tokens: 9_000_000, turns: 2_000 } })).toBe(false);
  });

  it('settings.update nhận budget theo từng mục (thay nguyên mục); mục thiếu trường hay key lạ bị từ chối', () => {
    expect(SettingsPatchSchema.safeParse({ budget: { chat: { tokens: 1, turns: 1, minutes: null } } }).success).toBe(true);
    expect(SettingsPatchSchema.safeParse({ budget: { chat: { tokens: 1 } } }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ budget: { foo: {} } }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ budget: {} }).success).toBe(false);
  });

  it('vai trò tuỳ chỉnh cấp app nằm ở agents.customRoles, id không trùng; settings.update không sửa được', () => {
    const base = AppSettingsSchema.shape.agents;
    const role = { id: 'tester', base: 'implementer', label: 'Tester' };
    expect(base.safeParse({ roles: {}, customRoles: [role] }).success).toBe(true);
    expect(base.safeParse({ roles: {}, customRoles: [role, { ...role, label: 'B' }] }).success).toBe(false);
    expect(SettingsPatchSchema.safeParse({ agents: { customRoles: [role] } }).success).toBe(false);
  });
});

describe('T-12-46 settings_changed (F12 R15, R16, R19)', () => {
  it('AC-12-11, AC-12-15 (contract): giá trị cũ / mới cho readScope, allowUnscopedProviders, decisions', () => {
    const ok = (p: object) => SettingsChangedPayloadSchema.safeParse(p).success;
    // payload Phase 1 service-settings đang ghi
    expect(ok({ key: 'security.readScope', before: 'worktree', after: 'unrestricted' })).toBe(true);
    expect(ok({ projectId: PID, key: 'project.readScope', before: null, after: 'unrestricted' })).toBe(true);
    expect(ok({ projectId: PID, key: 'project.allowUnscopedProviders', before: false, after: true })).toBe(true);
    const off = { mode: 'off', shadow: false };
    expect(ok({ projectId: PID, key: 'project.decisions', before: off, after: { mode: 'on', shadow: true } })).toBe(true);
    expect(ok({ keys: ['agents.customRoles.tester'] })).toBe(true);
    // thiếu project / sai kiểu / rỗng
    expect(ok({ key: 'project.readScope', before: null, after: 'worktree' })).toBe(false);
    expect(ok({ projectId: PID, key: 'project.allowUnscopedProviders', before: 'no', after: true })).toBe(false);
    expect(ok({ keys: [] })).toBe(false);
    // map payload của F13 (T-13-21) dùng đúng schema này
    expect(domainEventPayloadSchema('settings_changed')).toBe(SettingsChangedPayloadSchema);
  });
});

describe('T-12-46 Jev phần F12 (R18, R21)', () => {
  it('nhóm decisions có keyEnv (mặc định TYPESAFE_API_KEY) và callsPerSession (mặc định 50)', () => {
    expect(DEFAULT_DECISIONS_APP_SETTINGS.keyEnv).toBe(DEFAULT_DECISION_KEY_ENV);
    expect(DEFAULT_DECISION_KEY_ENV).toBe('TYPESAFE_API_KEY');
    expect(DEFAULT_DECISIONS_APP_SETTINGS.callsPerSession).toBe(50);
    const ok = (p: object) => DecisionsAppSettingsSchema.safeParse({ ...DEFAULT_DECISIONS_APP_SETTINGS, ...p }).success;
    expect(ok({ keyEnv: 'MY_JEV_KEY' })).toBe(true);
    for (const keyEnv of ['', '1KEY', 'A-B', 'A B', 'x'.repeat(129)]) expect(ok({ keyEnv })).toBe(false);
    expect(ok({ callsPerSession: DECISION_CALLS_PER_SESSION.min - 1 })).toBe(false);
    expect(ok({ callsPerSession: DECISION_CALLS_PER_SESSION.max + 1 })).toBe(false);
    expect(SettingsPatchSchema.safeParse({ decisions: { keyEnv: 'AIMLAPI_API_KEY', callsPerSession: 20 } }).success).toBe(true);
  });

  it('AC-12-14 (contract): decisions.status có keyEnv, trạng thái khoá missing / invalid, usage ngày / tháng, points[]', () => {
    const usage = { calls: 3, inputTokens: 1200, outputTokens: 0 };
    const points = BUILTIN_DECISION_POINTS.map((point) => ({
      point,
      threshold: point.startsWith('memory.') ? null : 0.8,
      mode: point === 'approval.scope_drift' || point === 'workflow.route' ? 'active' : 'shadow',
      auto30d: 4,
      escalated30d: 1,
    }));
    const status = { provider: 'decision-jev', profile: 'typesafe', keyEnv: 'TYPESAFE_API_KEY', model: 'jev-1.14.0', usageDay: usage, usageMonth: usage, points };
    for (const key of ['ok', 'missing', 'invalid', 'unreachable']) expect(DecisionsStatusSchema.safeParse({ ...status, key }).success).toBe(true);
    expect(ENGINE_QUERIES['decisions.status'].output.safeParse({ ...status, key: 'missing' }).success).toBe(true);
    // không có trường giá trị khoá; điểm phải là điểm built-in
    expect(DecisionsStatusSchema.safeParse({ ...status, key: 'ok', apiKey: 'sk-x' }).success).toBe(false);
    expect(DecisionsStatusSchema.safeParse({ ...status, key: 'ok', points: [{ ...points[0], point: 'step:ask' }] }).success).toBe(false);
  });
});

describe('T-12-46 vai trò (01 §3.3, F12 R6c)', () => {
  const builtin = {
    id: 'reviewer',
    base: 'reviewer',
    source: 'builtin',
    projectId: null,
    label: null,
    chain: null,
    overridesApp: false,
    workflowsUsing: 2,
    overriddenBy: [{ projectId: PID, name: 'web-shop' }],
    uncommitted: false,
  };

  it('role.save nhận định nghĩa vai trò tuỳ chỉnh; role.remove theo id; không đè vai trò gốc', () => {
    const save = ENGINE_COMMANDS['role.save'].input;
    expect(save.safeParse({ id: 'tester', base: 'implementer', label: 'Tester' }).success).toBe(true);
    expect(save.safeParse({ id: 'reviewer', base: 'reviewer', label: 'R' }).success).toBe(false);
    expect(save.safeParse({ id: 'tester', base: 'implementer', label: 'T', diversity: 'model' }).success).toBe(false);
    expect(ENGINE_COMMANDS['role.remove'].input.safeParse({ id: 'tester' }).success).toBe(true);
    expect(ENGINE_COMMANDS['role.remove'].input.safeParse({ id: 'planner' }).success).toBe(false);
  });

  it('AC-12-29 (contract): roles.list có nguồn, ghi đè, số workflow dùng, project đang ghi đè, cờ chưa commit, lỗi cấu hình', () => {
    expect(ENGINE_QUERIES['roles.list'].input.safeParse({}).success).toBe(true);
    expect(ENGINE_QUERIES['roles.list'].input.safeParse({ projectId: PID }).success).toBe(true);
    const project = {
      ...builtin,
      id: 'tester',
      base: 'implementer',
      source: 'project',
      projectId: PID,
      label: 'Tester',
      chain: [{ provider: 'claude', model: 'sonnet' }],
      overridesApp: true,
      overriddenBy: [],
      uncommitted: true,
    };
    const out = {
      items: [builtin, project],
      errors: [{ projectId: PID, file: '.aidev/roles.yaml', path: '/roles/qa/base', message: 'đổi base', roleId: 'qa', reason: 'base_changed' }],
    };
    expect(RolesListOutputSchema.safeParse(out).success).toBe(true);
    expect(ENGINE_QUERIES['roles.list'].output.safeParse(out).success).toBe(true);
    expect(RoleListItemSchema.safeParse({ ...builtin, source: 'team' }).success).toBe(false);
    expect(RoleListItemSchema.safeParse({ ...builtin, id: 'Bad Id' }).success).toBe(false);
  });
});

describe('T-12-46 danh sách chỉ đọc (F12 R15)', () => {
  it('isolation.status có danh sách nhạy cảm built-in và đường dẫn bảo vệ mặc định của policy', () => {
    const status = { level: 'A', supported: ['A'], sensitive: [...BUILTIN_SENSITIVE_PATTERNS], protectedPaths: [...DEFAULT_POLICY.protected_paths] };
    expect(IsolationStatusSchema.safeParse(status).success).toBe(true);
    expect(DEFAULT_POLICY.protected_paths).toContain('.aidev/**');
    const { protectedPaths: _p, ...old } = status;
    expect(IsolationStatusSchema.safeParse(old).success).toBe(false);
    expect(IsolationStatusSchema.safeParse({ ...status, protectedPaths: [''] }).success).toBe(false);
  });

  it('T-08-20: isolation.status nhận treeKill (tuỳ chọn), chỉ hai cách của ADR-006', () => {
    const status = { level: 'A', supported: ['A'], sensitive: [], protectedPaths: [] };
    expect(IsolationStatusSchema.parse(status)).not.toHaveProperty('treeKill');
    for (const treeKill of ['job-object', 'taskkill']) expect(IsolationStatusSchema.parse({ ...status, treeKill })).toMatchObject({ treeKill });
    expect(IsolationStatusSchema.safeParse({ ...status, treeKill: 'kill' }).success).toBe(false);
  });
});
