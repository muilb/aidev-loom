// Dữ liệu giả cho `settings.get` / `settings.update` (engine giả, README phase1 §4: UI làm trên engine giả tới M2).
// Giá trị mặc định theo 02 §12, §14.2 (Q4). Engine thật (T-12-03) là nguồn chuẩn; đây chỉ để dev / test UI.
import {
  APP_BUDGET_CAP,
  ApiFailure,
  AppSettingsSchema,
  applyUiPatch,
  DEFAULT_BOARD_SETTINGS,
  DEFAULT_CHAT_BUDGET,
  DEFAULT_DECISIONS_APP_SETTINGS,
  DEFAULT_RETENTION_SETTINGS,
  SCHEDULER_LIMITS,
  TREE_BUDGET_CAP,
  apiError,
  type AgentRole,
  type AppSettings,
  type BoardSettings,
  type RoleAssignment,
  type SettingsPatch,
  settingsView,
} from '@aidev/contracts';
import type { ApiName, ApiOutput, ApiParsedInput } from '@aidev/contracts';

/** Handler engine giả, cùng dạng `FakeHandler` của dev/fake-engine.ts (khai lại để không tạo vòng import). */
type FakeHandlers = { [N in ApiName]: (input: ApiParsedInput<N>) => ApiOutput<N> };

export function defaultFakeSettings(language: AppSettings['general']['language'] = 'vi'): AppSettings {
  return AppSettingsSchema.parse({
    general: { language, theme: 'system', notifications: true, iconLabels: false, closeAction: 'tray' },
    limits: { maxParallel: SCHEDULER_LIMITS.defaultMaxParallel, maxPerProject: SCHEDULER_LIMITS.defaultMaxPerProject, providers: {} },
    budget: { chat: { ...DEFAULT_CHAT_BUDGET }, session: { ...APP_BUDGET_CAP }, tree: { ...TREE_BUDGET_CAP } },
    agents: { roles: {} },
    security: { readScope: 'worktree', guards: [] },
    ui: {
      lastScreen: 'sessions',
      selectedProjectId: null,
      sidebar: {},
      collapsedProjects: [],
      sessions: { view: 'empty', openSessionId: null },
      projects: { projectId: null, tab: 'overview' },
      settings: { category: 'general' },
      lastWorkflow: {},
      workflows: { projectId: null, workflow: null },
      memory: { projectId: null },
      audit: { projectId: null },
    },
  });
}

/**
 * Gộp patch như engine: mỗi nhóm gộp nông theo khoá (khoá vắng giữ nguyên); `agents.roles` gộp theo vai trò,
 * `null` = xoá phần đã sửa (về mặc định, F12 R6). Budget sai trần → lỗi như engine (T-12-25).
 */
export function applySettingsPatch(cur: AppSettings, patch: SettingsPatch): AppSettings {
  const next = structuredClone(cur);
  for (const group of ['general', 'limits', 'budget', 'security'] as const) {
    const p = patch[group];
    if (p) Object.assign(next[group], p);
  }
  if (patch.board) next.board = { ...DEFAULT_BOARD_SETTINGS, ...next.board, ...patch.board };
  if (patch.ui) next.ui = applyUiPatch(next.ui, patch.ui);
  if (patch.decisions) next.decisions = { ...DEFAULT_DECISIONS_APP_SETTINGS, ...next.decisions, ...patch.decisions };
  if (patch.retention) next.retention = { ...DEFAULT_RETENTION_SETTINGS, ...next.retention, ...patch.retention };
  const rolePatch = (patch.agents?.roles ?? {}) as Partial<Record<AgentRole, RoleAssignment | null>>;
  const merged = { ...next.agents.roles, ...rolePatch };
  next.agents.roles = Object.fromEntries(Object.entries(merged).filter(([, a]) => a !== null)) as AppSettings['agents']['roles'];
  const parsed = AppSettingsSchema.safeParse(next);
  if (parsed.success) return parsed.data;
  const fieldErrors = Object.fromEntries(parsed.error.issues.map((i) => [i.path.join('.'), i.message]));
  throw new ApiFailure(apiError('invalid_input', 'fake: settings', { reason: parsed.error.issues[0]?.message ?? 'settings_invalid', fieldErrors }));
}

export interface FakeSettingsStore {
  current(): AppSettings;
  /** Thay vai trò tuỳ chỉnh cấp app (cho `role.save` / `role.remove` giả, fake-roles.ts). */
  setCustomRoles(roles: NonNullable<AppSettings['agents']['customRoles']>): void;
  /** Trạm vừa cấp hoặc vừa bỏ danh tính của máy này (F17, cho `board.join` / `board.leave` giả). */
  setJoined(joined: BoardSettings['joined']): void;
  /** Cho `board.pause` / `board.resume` giả. */
  setPaused(paused: boolean): void;
  /** Vừa xác nhận dấu của trạm (cho `board.confirmCert` giả). */
  setCert(address: string, fingerprint: string): void;
  handlers: Pick<FakeHandlers, 'settings.get' | 'settings.update'>;
}

export function createFakeSettings(initial: AppSettings = defaultFakeSettings()): FakeSettingsStore {
  let state = initial;
  return {
    current: () => state,
    setCustomRoles: (customRoles) => {
      state = AppSettingsSchema.parse({ ...state, agents: { ...state.agents, customRoles } });
    },
    setJoined: (joined) => {
      state = { ...state, board: { ...DEFAULT_BOARD_SETTINGS, ...state.board, joined } };
    },
    setPaused: (paused) => {
      state = { ...state, board: { ...DEFAULT_BOARD_SETTINGS, ...state.board, paused } };
    },
    setCert: (address, fingerprint) => {
      state = { ...state, board: { ...DEFAULT_BOARD_SETTINGS, ...state.board, address, cert: { pem: 'fake', fingerprint } } };
    },
    handlers: {
      'settings.get': () => settingsView(state),
      'settings.update': (patch) => {
        state = applySettingsPatch(state, patch);
        return state;
      },
    },
  };
}
