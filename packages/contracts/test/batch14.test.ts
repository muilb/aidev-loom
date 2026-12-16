// Contract đợt 14 (spec #88): 02 §5 `session_not_found`, F12 R2 / R2b `project.trustInfo`, 01 §11 `diagnostics.export`.
import { describe, expect, it } from 'vitest';
import {
  AGENT_ERROR_CODES, agentError, APP_BUDGET_CAP, DEFAULT_CHAT_BUDGET, DEFAULT_ROLE_ASSIGNMENTS, ENGINE_COMMANDS, ENGINE_QUERIES,
  AUDIT_KEY_STATUSES, EngineStatusSchema, ProjectSchema, ProviderManifestSchema, RETRYABLE_ERROR_CODES, SCHEDULER_LIMITS,
  TREE_BUDGET_CAP, classifyErrorText, settingsView, TRUST_STATES, type AppSettings,
} from '../src/index.ts';

const PID = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D4';
const SHA = 'a'.repeat(40);
const HASH = 'b'.repeat(64);
const cmd = { kind: 'check.run', name: 'test', run: 'pnpm test', file: '.aidev/checks.yaml' } as const;

/** Cài đặt hợp lệ tối thiểu (cùng giá trị mặc định 02 §14.1–14.2). */
const defaults = (): AppSettings => ({
  general: { language: 'vi', theme: 'system', notifications: true, iconLabels: false, closeAction: 'tray' },
  limits: { maxParallel: SCHEDULER_LIMITS.defaultMaxParallel, maxPerProject: SCHEDULER_LIMITS.defaultMaxPerProject, providers: {} },
  budget: { chat: { ...DEFAULT_CHAT_BUDGET }, session: { ...APP_BUDGET_CAP }, tree: { ...TREE_BUDGET_CAP } },
  agents: { roles: {} },
  security: { readScope: 'worktree', guards: [] },
  ui: {
    lastScreen: 'sessions', selectedProjectId: null, sidebar: {}, collapsedProjects: [],
    sessions: { view: 'empty', openSessionId: null }, projects: { projectId: null, tab: 'overview' },
    settings: { category: 'general' }, lastWorkflow: {},
    workflows: { projectId: null, workflow: null }, memory: { projectId: null }, audit: { projectId: null },
  },
});

describe('contracts đợt 14', () => {
  it('AC-06-36: session_not_found là mã lỗi agent, không retryable; phân loại văn bản không bao giờ ra mã này', () => {
    expect(AGENT_ERROR_CODES).toContain('session_not_found');
    expect(RETRYABLE_ERROR_CODES).not.toContain('session_not_found');
    expect(agentError('session_not_found', 'không có phiên')).toMatchObject({ type: 'error', code: 'session_not_found', retryable: false });
    for (const msg of ['session not found', 'No conversation found with session ID x', 'HTTP 500', 'ECONNRESET']) {
      expect(classifyErrorText(msg), msg).not.toBe('session_not_found');
    }
  });

  it('AC-12-37: project.trustInfo trả trạng thái untrusted / trusted / needs_retrust, configSha + commandsHash; diff tuỳ chọn', () => {
    expect(TRUST_STATES).toEqual(['untrusted', 'trusted', 'needs_retrust']);
    const q = ENGINE_QUERIES['project.trustInfo'];
    expect(q.input.safeParse({ projectId: PID }).success).toBe(true);
    const info = { state: 'untrusted', configSha: SHA, commandsHash: HASH, files: ['.aidev/checks.yaml'], commands: [cmd] };
    expect(q.output.safeParse(info).success).toBe(true);
    expect(q.output.safeParse({ ...info, configSha: null, commands: [] }).success).toBe(true);
    expect(q.output.safeParse({ ...info, state: 'ready' }).success).toBe(false);
    const lastCommit = { sha: SHA, author: 'Nguyễn Văn A <a@example.invalid>' };
    const diff = { added: [{ ...cmd, lastCommit }], changed: [{ before: cmd, after: { ...cmd, run: 'pnpm t' }, lastCommit }], removed: [] };
    expect(q.output.safeParse({ ...info, state: 'needs_retrust', diff }).success).toBe(true);
    expect(q.output.safeParse({ ...info, diff: { ...diff, added: [cmd] } }).success).toBe(false);
  });

  it('AC-12-39: diagnostics.export({targetDir, includeTranscripts?: false}) → {path, bytes}', () => {
    const c = ENGINE_COMMANDS['diagnostics.export'];
    const dir = String.raw`C:\Users\Nguyễn Văn\Tài liệu`;
    expect(c.input.parse({ targetDir: dir })).toEqual({ targetDir: dir, includeTranscripts: false });
    expect(c.input.safeParse({ targetDir: '' }).success).toBe(false);
    expect(c.input.safeParse({ targetDir: dir, extra: 1 }).success).toBe(false);
    expect(c.output.safeParse({ path: `${dir}\\aidev-diagnostics-20261210T101500.zip`, bytes: 1024 }).success).toBe(true);
    expect(c.output.safeParse({ path: `${dir}\\a.zip`, bytes: -1 }).success).toBe(false);
  });

  it('AC-12-40: settings.update vá agents.roles theo vai trò (null = về mặc định); settings.get kèm agentDefaults + nguồn', () => {
    const patch = ENGINE_COMMANDS['settings.update'].input;
    const custom = { chain: [{ provider: 'fake', model: 'fake-large' }] };
    expect(patch.parse({ agents: { roles: { assistant: null } } })).toEqual({ agents: { roles: { assistant: null } } });
    expect(patch.safeParse({ agents: { roles: { reviewer: custom, assistant: null } } }).success).toBe(true);
    expect(patch.safeParse({ agents: { roles: { lạ: null } } }).success).toBe(false);
    const view = settingsView({ ...defaults(), agents: { roles: { assistant: custom } } });
    expect(view.agentDefaults.roles).toEqual(DEFAULT_ROLE_ASSIGNMENTS);
    expect(view.agentRoleSources).toEqual({ implementer: 'default', reviewer: 'default', planner: 'default', assistant: 'custom' });
    expect(ENGINE_QUERIES['settings.get'].output.safeParse(view).success).toBe(true);
    expect(ENGINE_QUERIES['settings.get'].output.safeParse({ ...view, agentRoleSources: { assistant: 'custom' } }).success).toBe(false);
  });

  it('AC-12-37 / AC-12-38: project.trust nhận {projectId, configSha, commandsHash}; Project và projects.health có trust.state', () => {
    const trust = ENGINE_COMMANDS['project.trust'].input;
    expect(trust.safeParse({ projectId: PID, configSha: SHA, commandsHash: HASH }).success).toBe(true);
    expect(trust.safeParse({ projectId: PID, configSha: null, commandsHash: HASH }).success).toBe(true);
    expect(trust.safeParse({ projectId: PID, commandsHash: HASH }).success).toBe(false);
    const health = { trustRequired: false, requiresUpdate: false, fetchStale: false, identityMissing: false, teamConfigDiffers: false };
    const item = ENGINE_QUERIES['projects.health'].output;
    expect(item.safeParse({ items: [{ projectId: PID, health, trust: { state: 'needs_retrust' } }] }).success).toBe(true);
    expect(item.safeParse({ items: [{ projectId: PID, health }] }).success).toBe(false);
    expect(ProjectSchema.shape.trust.safeParse({ state: 'untrusted' }).success).toBe(true);
    expect('trusted' in ProjectSchema.shape).toBe(false);
  });

  it('01 §3.3: manifest auth có loginHintKey (khoá i18n) + loginCommand tuỳ chọn; không còn loginHint', () => {
    const auth = ProviderManifestSchema.shape.auth;
    expect(auth.safeParse({ methods: ['cli-login'], envKeys: [], loginHintKey: 'provider.claude.loginHint', loginCommand: 'claude' }).success).toBe(true);
    expect(auth.safeParse({ methods: ['env-key'], envKeys: ['X'], loginHintKey: 'provider.x.loginHint' }).success).toBe(true);
    expect(auth.safeParse({ methods: ['env-key'], envKeys: [], loginHint: 'Đặt X' }).success).toBe(false);
  });

  it('01 §4: một bộ tên trạng thái khoá audit cho kênh main ⇄ engine', () => {
    expect(AUDIT_KEY_STATUSES).toEqual(['ok', 'no_safe_storage', 'active_key_lost']);
    expect(EngineStatusSchema.safeParse({ type: 'audit', audit: 'no_safe_storage' }).success).toBe(true);
    expect(EngineStatusSchema.safeParse({ type: 'audit', audit: 'unavailable' }).success).toBe(false);
    expect(EngineStatusSchema.safeParse({ type: 'audit', audit: 'ready' }).success).toBe(false);
  });
});
