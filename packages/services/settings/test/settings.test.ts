import {
  APP_BUDGET_CAP, AppSettingsSchema, DEFAULT_CHAT_BUDGET, DEFAULT_DECISIONS_APP_SETTINGS, SESSION_BUDGET_HARD_CAP, settingsView, TREE_BUDGET_CAP,
} from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { kernelEnv, type KernelEnv } from '@aidev/kernel/testing';
import {
  createSettingsStore, defaultLocale, defaultSettings, providerMaxConcurrent, registerSettingsHandlers,
} from '../src/index.ts';

let env: KernelEnv;
afterEach(() => env?.close());

function setup(systemLocales: string[] = ['vi-VN'], keyring?: null) {
  env = kernelEnv(keyring === null ? { keyring: null } : {});
  registerSettingsHandlers(env.router, { systemLocales });
  return env;
}

describe('service-settings — mặc định (F12 R13, 02 §14.2)', () => {
  it('AC-12-09: ngôn ngữ mặc định theo Windows — ja-JP → ja, vi-VN → vi, en-US → vi', () => {
    expect(defaultLocale(['ja-JP'])).toBe('ja');
    expect(defaultLocale(['ja'])).toBe('ja');
    expect(defaultLocale(['vi-VN'])).toBe('vi');
    expect(defaultLocale(['en-US', 'ja-JP'])).toBe('vi');
    expect(defaultLocale([])).toBe('vi');
  });

  it('mặc định hợp lệ theo schema; theme hệ thống, nhãn icon tắt, đóng = khay, budget theo 02 §14.2', () => {
    const s = defaultSettings(['ja-JP']);
    expect(AppSettingsSchema.parse(s)).toEqual(s);
    expect(s.general).toEqual({ language: 'ja', theme: 'system', notifications: true, iconLabels: false, closeAction: 'tray' });
    expect(s.budget).toEqual({ chat: DEFAULT_CHAT_BUDGET, session: APP_BUDGET_CAP, tree: TREE_BUDGET_CAP });
    expect(s.limits).toMatchObject({ maxParallel: 2, maxPerProject: 2 });
    expect(providerMaxConcurrent(s, 'claude')).toBe(2);
  });

  it('settings.get khi chưa lưu gì = mặc định theo ngôn ngữ hệ thống', async () => {
    setup(['ja-JP']);
    expect(await env.call('settings.get', {})).toEqual(settingsView(defaultSettings(['ja-JP'])));
  });
});

describe('service-settings — settings.update', () => {
  it('AC-12-09: đổi ngôn ngữ → lưu, get trả giá trị mới (sau khởi động lại vẫn giữ)', async () => {
    setup(['vi-VN']);
    const out = await env.call('settings.update', { general: { language: 'ja' } });
    expect(out.general.language).toBe('ja');
    expect(out.general.theme).toBe('system');
    // store mới trên cùng DB (giả lập khởi động lại)
    expect(createSettingsStore(env.services, { systemLocales: ['vi-VN'] }).get().general.language).toBe('ja');
  });

  it('nhóm decisions (F14 R1–R3, R10): mặc định typesafe + model ghim; sửa từng khoá; model không ghim → invalid_input', async () => {
    setup();
    expect(defaultSettings().decisions).toEqual(DEFAULT_DECISIONS_APP_SETTINGS);
    const out = await env.call('settings.update', { decisions: { maxStateChars: 80_000 } });
    expect(out.decisions).toEqual({ ...DEFAULT_DECISIONS_APP_SETTINGS, maxStateChars: 80_000 });
    expect(createSettingsStore(env.services).get().decisions?.maxStateChars).toBe(80_000);
    expect((await env.callError('settings.update', { decisions: { model: 'jev-1.14' } })).code).toBe('invalid_input');
  });

  it('AC-12-04: key lạ → invalid_input, không lưu gì', async () => {
    setup();
    expect((await env.callError('settings.update', { general: { foo: 1 } })).code).toBe('invalid_input');
    expect((await env.callError('settings.update', { bar: {} })).code).toBe('invalid_input');
    expect((await env.callError('settings.update', {})).code).toBe('invalid_input');
    expect(env.db.prepare('SELECT COUNT(*) AS n FROM settings').get<{ n: number }>()?.n).toBe(0);
  });

  it('AC-12-05: maxParallel 0 / 9 bị từ chối; budget thiếu trường bị từ chối', async () => {
    setup();
    expect((await env.callError('settings.update', { limits: { maxParallel: 0 } })).code).toBe('invalid_input');
    expect((await env.callError('settings.update', { limits: { maxParallel: 9 } })).code).toBe('invalid_input');
    expect((await env.callError('settings.update', { budget: { chat: { tokens: 1 } } })).code).toBe('invalid_input');
    const ok = await env.call('settings.update', { limits: { maxParallel: 4, providers: { claude: { maxConcurrent: 3 } } } });
    expect(ok.limits).toEqual({ maxParallel: 4, maxPerProject: 2, providers: { claude: { maxConcurrent: 3 } } });
    expect(providerMaxConcurrent(ok, 'claude')).toBe(3);
  });

  it('F12 R9: budget sửa được trong trần, lưu lại; vượt trần → invalid_input, không lưu', async () => {
    setup();
    const chat = { tokens: 500_000, turns: 60, minutes: 30 };
    const out = await env.call('settings.update', { budget: { chat } });
    expect(out.budget).toEqual({ chat, session: APP_BUDGET_CAP, tree: TREE_BUDGET_CAP });
    expect((await env.call('settings.get', {})).budget.chat).toEqual(chat);
    // Mặc định chat vượt trần session; trần session vượt trần cứng; trần cây nhỏ hơn trần một session.
    const over = [
      [{ chat: { ...chat, turns: APP_BUDGET_CAP.turns + 1 } }, 'budget_over_cap', { 'budget.chat': 'budget_over_cap' }],
      [{ session: { ...SESSION_BUDGET_HARD_CAP, tokens: SESSION_BUDGET_HARD_CAP.tokens + 1 } }, 'budget_over_cap', { 'budget.session': 'budget_over_cap' }],
      [{ tree: { tokens: 1000, turns: 10 } }, 'tree_below_session', { 'budget.tree': 'tree_below_session' }],
    ] as const;
    for (const [budget, reason, fieldErrors] of over) {
      expect(await env.callError('settings.update', { budget })).toMatchObject({ code: 'invalid_input', reason, fieldErrors });
    }
    expect((await env.call('settings.get', {})).budget.chat).toEqual(chat);
    expect(env.events).toEqual([]);
    // Trần session nâng được tới trần cứng (02 §14.2).
    const raised = await env.call('settings.update', { budget: { session: { ...SESSION_BUDGET_HARD_CAP } } });
    expect(raised.budget.session).toEqual(SESSION_BUDGET_HARD_CAP);
  });

  it('ui.* lưu theo khoá, không đụng khoá khác của nhóm; không ghi event', async () => {
    setup();
    await env.call('settings.update', { ui: { lastScreen: 'projects' } });
    const out = await env.call('settings.update', { ui: { collapsedProjects: ['01JF0000000000000000000000'] } });
    expect(out.ui.lastScreen).toBe('projects');
    expect(out.ui.collapsedProjects).toEqual(['01JF0000000000000000000000']);
    expect(env.events).toEqual([]);
  });

  it('T-16-40 (F16 R25): ui.projectWindows gộp theo project — hai cửa sổ lưu xen kẽ không mất của nhau; null xoá; vượt trần không lưu', async () => {
    setup();
    const [a, b] = ['01JF000000000000000000000A', '01JF000000000000000000000B'];
    await env.call('settings.update', { ui: { projectWindows: { [a]: { open: true } } } });
    await env.call('settings.update', { ui: { projectWindows: { [b]: { open: true } }, lastScreen: 'audit' } });
    await env.call('settings.update', { ui: { projectWindows: { [a]: { lastScreen: 'memory' } } } });
    const both = { [a]: { open: true, lastScreen: 'memory' }, [b]: { open: true } };
    expect((await env.call('settings.get', {})).ui).toMatchObject({ lastScreen: 'audit', projectWindows: both });
    const many = Object.fromEntries(Array.from({ length: 499 }, (_, i) => [`01JF${String(i).padStart(22, '0')}`, { open: false }]));
    expect((await env.callError('settings.update', { ui: { projectWindows: many } })).code).toBe('invalid_input');
    expect((await env.call('settings.update', { ui: { projectWindows: { [a]: null } } })).ui.projectWindows).toEqual({ [b]: { open: true } });
    expect(env.events).toEqual([]);
  });

  it('ui.* vẫn lưu được khi không có khoá audit (không ghi event)', async () => {
    setup(['vi-VN'], null);
    expect((await env.call('settings.update', { general: { theme: 'dark' } })).general.theme).toBe('dark');
  });

  it('AC-12-11 (engine): đổi readScope → event settings_changed ghi giá trị cũ và mới; đặt lại cùng giá trị → không ghi', async () => {
    setup();
    await env.call('settings.update', { security: { readScope: 'unrestricted' } });
    expect(env.events).toHaveLength(1);
    expect(env.events[0]).toMatchObject({
      type: 'settings_changed', actor: 'user', sessionId: null,
      payload: { key: 'security.readScope', before: 'worktree', after: 'unrestricted' },
    });
    await env.call('settings.update', { security: { readScope: 'unrestricted' } });
    expect(env.events).toHaveLength(1);
  });

  it('dòng lưu hỏng (JSON lỗi / khoá cũ) → nhóm đó về mặc định, nhóm khác giữ nguyên', async () => {
    setup();
    env.db.prepare('INSERT INTO settings (key, value_json) VALUES (?, ?)').run('general', '{"language":"ja","old":1}');
    env.db.prepare('INSERT INTO settings (key, value_json) VALUES (?, ?)').run('limits', 'not json');
    env.db.prepare('INSERT INTO settings (key, value_json) VALUES (?, ?)').run('ui', '{"lastScreen":"memory"}');
    env.db.prepare('INSERT INTO settings (key, value_json) VALUES (?, ?)').run('unknown', '{}');
    const s = await env.call('settings.get', {});
    expect(s.general.language).toBe('vi');
    expect(s.limits.maxParallel).toBe(2);
    expect(s.ui.lastScreen).toBe('memory');
  });

  it('security.guards: dòng security lưu từ Phase 1 (chỉ readScope) → guards mặc định rỗng; đặt guard lưu đủ thứ tự (02 §7.3)', async () => {
    setup();
    env.db.prepare('INSERT INTO settings (key, value_json) VALUES (?, ?)').run('security', '{"readScope":"unrestricted"}');
    expect((await env.call('settings.get', {})).security).toEqual({ readScope: 'unrestricted', guards: [] });
    const g = { name: 'g1', run: ['node', 'g.js'], mode: 'spawn', timeout: 3, enabled: true } as const;
    const after = await env.call('settings.update', { security: { guards: [g, { ...g, name: 'g2', enabled: false }] } });
    expect(after.security.guards.map((x) => x.name)).toEqual(['g1', 'g2']);
    expect((await env.call('settings.get', {})).security.readScope).toBe('unrestricted');
  });

  it('F12 R17, INV-03: đổi guard cấp app → settings_changed nêu guard nào, phần nào đổi; gửi lại y nguyên → không ghi', async () => {
    setup();
    const g = (name: string, over = {}) => ({ name, run: ['node', `${name}.js`], mode: 'spawn' as const, timeout: 3, enabled: true, ...over });
    const save = async (guards: unknown[], extra = {}) => {
      const seen = env.events.length;
      await env.call('settings.update', { security: { guards, ...extra } } as never);
      return env.events.slice(seen).map((e) => {
        expect(e).toMatchObject({ type: 'settings_changed', actor: 'user', sessionId: null });
        return e.payload;
      });
    };
    const keys = (...ks: string[]) => [{ keys: ks.map((k) => `security.guards.${k}`) }];
    expect(await save([g('g1'), g('g2')])).toEqual(keys('g1.added', 'g2.added'));
    expect(await save([g('g1'), g('g2')])).toEqual([]);
    expect(await save([g('g1', { enabled: false }), g('g2', { run: ['node', 'x.js'], timeout: 4, mode: 'persistent', match: { tools: ['Read'] } })])).toEqual(
      keys('g1.enabled', 'g2.match', 'g2.run', 'g2.mode', 'g2.timeout'),
    );
    await save([g('g1'), g('g2')]);
    expect(await save([g('g2'), g('g1')])).toEqual(keys('order'));
    expect(await save([g('g1')])).toEqual(keys('g2.removed'));
    expect(await save([], { readScope: 'unrestricted' })).toEqual([{ key: 'security.readScope', before: 'worktree', after: 'unrestricted' }, ...keys('g1.removed')]);
    // 32 guard cũ bỏ, 32 guard mới thêm = 64 khoá → hai event, mỗi event tối đa 50 khoá.
    const many = (p: string) => Array.from({ length: 32 }, (_, i) => g(`${p}${i}`));
    await save(many('a'));
    expect((await save(many('b'))).map((p) => (p as { keys: string[] }).keys.length)).toEqual([50, 14]);
  });

  it('F12 R17: không có khoá audit → không đổi được guard (chốt bảo mật phải có event)', async () => {
    setup(['vi-VN'], null);
    const g = { name: 'g1', run: ['node', 'g.js'], mode: 'spawn', timeout: 3, enabled: true } as const;
    await expect(env.call('settings.update', { security: { guards: [g] } })).rejects.toMatchObject({ code: 'audit_unavailable' });
    expect((await env.call('settings.get', {})).security.guards).toEqual([]);
  });
});

describe('service-settings — agentDefaults và "Về mặc định" (F12 R6)', () => {
  const custom = { chain: [{ provider: 'claude', model: 'haiku' }] };

  it('AC-12-40 (engine): settings.get trả agentDefaults đủ vai trò; vai trò đã sửa = custom, còn lại = default', async () => {
    setup();
    const before = await env.call('settings.get', {});
    expect(Object.values(before.agentRoleSources).every((s) => s === 'default')).toBe(true);
    await env.call('settings.update', { agents: { roles: { reviewer: custom, planner: custom } } });
    const s = await env.call('settings.get', {});
    expect(s.agentRoleSources.reviewer).toBe('custom');
    expect(s.agentRoleSources.planner).toBe('custom');
    expect(s.agentRoleSources.implementer).toBe('default');
    expect(s.agentDefaults.roles.reviewer).toEqual(before.agentDefaults.roles.reviewer);
  });

  it('AC-12-40 (engine): roles {reviewer: null} → reviewer về mặc định (trùng agentDefaults), planner giữ nguyên', async () => {
    setup();
    await env.call('settings.update', { agents: { roles: { reviewer: custom, planner: custom } } });
    await env.call('settings.update', { agents: { roles: { reviewer: null } } });
    const s = await env.call('settings.get', {});
    expect(s.agentRoleSources.reviewer).toBe('default');
    expect(s.agents.roles.reviewer).toBeUndefined();
    expect(s.agents.roles.planner).toEqual(custom);
    // khởi động lại vẫn giữ
    const stored = createSettingsStore(env.services, { systemLocales: ['vi-VN'] }).get();
    expect(settingsView(stored).agentRoleSources).toMatchObject({ reviewer: 'default', planner: 'custom' });
  });

  it('vai trò vắng trong patch → giữ nguyên; null cho vai trò chưa sửa → không lỗi; chuỗi rỗng → invalid_input', async () => {
    setup();
    await env.call('settings.update', { agents: { roles: { assistant: custom } } });
    await env.call('settings.update', { agents: { roles: { implementer: null } } });
    expect((await env.call('settings.get', {})).agents.roles).toEqual({ assistant: custom });
    expect((await env.callError('settings.update', { agents: { roles: { assistant: { chain: [] } } } })).code).toBe('invalid_input');
    expect((await env.call('settings.get', {})).agents.roles).toEqual({ assistant: custom });
  });
});

describe('service-settings — vị trí màn Phase 2 (T-16-32, F16 R4)', () => {
  it('AC-16-03: nhóm ui lưu từ Phase 1 (chưa có workflows / memory / audit) vẫn đọc được, khoá mới lấy mặc định', () => {
    setup();
    const phase1 = { ...defaultSettings().ui } as Record<string, unknown>;
    delete phase1.workflows;
    delete phase1.memory;
    delete phase1.audit;
    env.db.prepare('INSERT INTO settings (key, value_json) VALUES (?, ?)').run('ui', JSON.stringify({ ...phase1, lastScreen: 'memory' }));
    const ui = createSettingsStore(env.services).get().ui;
    expect(ui.lastScreen).toBe('memory');
    expect(ui.workflows).toEqual({ projectId: null, workflow: null });
    expect(ui.memory).toEqual({ projectId: null });
  });

  it('AC-16-03: đổi project trong màn Memory chỉ đổi ui.memory, không đổi project đang chọn', async () => {
    setup();
    const p1 = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D4';
    const p2 = '01JBZ8Q3W5V6X7Y8Z9A0B1C2D5';
    await env.call('settings.update', { ui: { selectedProjectId: p1 } });
    const out = await env.call('settings.update', { ui: { memory: { projectId: p2 } } });
    expect(out.ui.selectedProjectId).toBe(p1);
    expect(out.ui.memory).toEqual({ projectId: p2 });
    expect(out.ui.audit).toEqual({ projectId: null });
  });
});
