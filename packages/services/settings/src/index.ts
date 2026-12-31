// @aidev/service-settings — cài đặt cấp app (02 §12, F12 R8, R9, R13, R15; F16 §6). Bảng `settings(key, value_json)`:
// mỗi nhóm của `AppSettings` một dòng (`general`, `limits`, `budget`, `agents`, `security`, `ui`, `decisions`, `retention`, `board`).
// Giá trị không lưu = mặc định. `budget` sửa được từ Phase 2 (F12 R9): mặc định ≤ trần, kiểm bằng `BudgetSettingsSchema`.
import {
  AGENT_ENV_BASE, AGENT_ENV_FORCED, APP_BUDGET_CAP, ApiFailure, AppSettingsSchema, apiError, applyUiPatch, BoardSettingsSchema, DEFAULT_BOARD_SETTINGS, DEFAULT_CHAT_BUDGET,
  DEFAULT_DECISION_KEY_ENV, DEFAULT_DECISIONS_APP_SETTINGS, DEFAULT_RETENTION_SETTINGS, SCHEDULER_LIMITS, TREE_BUDGET_CAP,
  type AppGuard, type AppSettings, type BoardSettings, type DecisionsAppSettings, type Locale, type SettingsChangedPayload, type SettingsPatch, settingsView,
} from '@aidev/contracts';
import type { KernelRouter, KernelServices } from '@aidev/kernel';

/** Nhóm cài đặt được lưu. */
export const STORED_SETTINGS_GROUPS = ['general', 'limits', 'budget', 'agents', 'security', 'ui', 'decisions', 'retention', 'board'] as const;
type StoredGroup = (typeof STORED_SETTINGS_GROUPS)[number];

/**
 * Ngôn ngữ mặc định theo ngôn ngữ Windows (F12 R13): `ja*` → `ja`, `vi*` → `vi`, khác → `vi`.
 * Chỉ xét ngôn ngữ ưu tiên đầu tiên của hệ thống.
 */
export function defaultLocale(systemLocales: readonly string[]): Locale {
  const first = (systemLocales[0] ?? '').toLowerCase().split(/[-_]/)[0];
  return first === 'ja' ? 'ja' : 'vi';
}

/**
 * Ngôn ngữ hệ thống mà tiến trình engine thấy (ICU) — fallback.
 * TODO(T-12-03): dùng `EngineInitSchema.systemLanguages` (main truyền `app.getPreferredSystemLanguages()`, plan F12 §3)
 * khi PR contract của N-a merge; engine-host truyền vào `registerSettingsHandlers(router, {systemLocales})`.
 */
export function processLocales(): string[] {
  try {
    return [Intl.DateTimeFormat().resolvedOptions().locale];
  } catch {
    return [];
  }
}

/** Cài đặt mặc định khi chưa lưu gì (F12 R13, F16 R2 / R17, 02 §14.1–14.2). */
export function defaultSettings(systemLocales: readonly string[] = processLocales()): AppSettings {
  return {
    general: { language: defaultLocale(systemLocales), theme: 'system', notifications: true, iconLabels: false, closeAction: 'tray' },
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
    decisions: { ...DEFAULT_DECISIONS_APP_SETTINGS },
    retention: structuredClone(DEFAULT_RETENTION_SETTINGS),
    board: { ...DEFAULT_BOARD_SETTINGS },
  };
}

/** Số lượt agent tối đa chạy cùng lúc của một provider (F12 R8; mặc định 2). */
export function providerMaxConcurrent(settings: AppSettings, provider: string): number {
  return settings.limits.providers[provider]?.maxConcurrent ?? SCHEDULER_LIMITS.defaultMaxConcurrent;
}

/**
 * Nhóm `decisions` đang dùng (F12 R18, F14 R1–R3): vắng = mặc định. engine-host đọc mỗi lần để tạo provider Jev (T-14-11)
 * và che biến khoá trong gói chẩn đoán. Chỉ có TÊN biến khoá; giá trị khoá không bao giờ ở settings (F14 R2, AC-12-17).
 */
export function decisionsSettings(settings: AppSettings): DecisionsAppSettings {
  return settings.decisions ?? { ...DEFAULT_DECISIONS_APP_SETTINGS };
}

/**
 * Tên biến không được làm biến khoá Jev (AC-12-17): biến luôn có trong env process agent (02 §5 `AGENT_ENV_BASE`, biến ép)
 * — đặt khoá vào đó thì khoá lọt sang agent — và khoá audit (ADR-007), đặt vào đó thì khoá audit bị gửi tới host Jev.
 */
const RESERVED_KEY_ENVS = new Set([...AGENT_ENV_BASE, ...Object.keys(AGENT_ENV_FORCED), 'AIDEV_AUDIT_KEY_HEX'].map((k) => k.toUpperCase()));
export function decisionKeyEnvReserved(name: string): boolean {
  return RESERVED_KEY_ENVS.has(name.toUpperCase());
}

export interface SettingsStoreOptions {
  /** Ngôn ngữ ưu tiên của hệ thống (đầu = ưu tiên nhất); vắng = ICU của tiến trình. */
  systemLocales?: readonly string[];
  /** Env của tiến trình engine (vắng = `process.env`): chỉ để nhận ra khoá Jev bị dán nhầm vào ô tên biến. */
  env?: Readonly<Record<string, string | undefined>>;
}

/**
 * Kiểm tên biến khoá mới (F12 R18, AC-12-17). Dán nhầm giá trị khoá vào ô tên biến (khoá chỉ gồm chữ / số / `_` vẫn qua
 * regex tên biến) → từ chối, không lưu vào DB; message / details không chứa giá trị.
 */
function checkKeyEnv(next: string, before: DecisionsAppSettings, env: Readonly<Record<string, string | undefined>>): void {
  const invalid = (reason: string) => new ApiFailure(apiError('invalid_input', 'Tên biến khoá Jev không hợp lệ', { reason }));
  if (decisionKeyEnvReserved(next)) throw invalid('decision_key_env_reserved');
  const keys = new Set([before.keyEnv, DEFAULT_DECISION_KEY_ENV].map((k) => env[k]).filter((v) => v !== undefined && v !== ''));
  if (keys.has(next)) throw invalid('decision_key_env_is_value');
}

const BUDGET_REASONS: readonly string[] = ['budget_over_cap', 'tree_below_session'];

/** Nhóm `budget` sai trần (F12 R9) → `reason` là lỗi đầu, `fieldErrors` nêu từng mục (`budget.session`…); còn lại `settings_invalid`. */
function invalidSettings(issues: readonly { path: readonly PropertyKey[]; message: string }[]): ApiFailure {
  const budget = issues.filter((i) => i.path[0] === 'budget' && BUDGET_REASONS.includes(i.message));
  const first = budget[0];
  if (!first) return new ApiFailure(apiError('invalid_input', 'Cài đặt không hợp lệ', { reason: 'settings_invalid' }));
  const fieldErrors = Object.fromEntries(budget.map((i) => [i.path.join('.'), i.message]));
  return new ApiFailure(apiError('invalid_input', 'Budget không hợp lệ', { reason: first.message, fieldErrors }));
}

export interface SettingsStore {
  get(): AppSettings;
  /** Áp patch (đã parse bằng `SettingsPatchSchema`); kết quả không hợp lệ → ném `ApiFailure` `invalid_input`. */
  update(patch: SettingsPatch, actor?: 'user' | 'system'): AppSettings;
  /** Ghi nhóm `board`, kể cả chứng chỉ, danh tính và tạm dừng: chỉ `service-board` gọi, `settings.update` không nhận các khoá đó. */
  writeBoard(patch: Partial<BoardSettings>): void;
}

const SELECT_SQL = 'SELECT key, value_json AS valueJson FROM settings';
const UPSERT_SQL = 'INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json';

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Vá nhóm `agents` theo từng vai trò (F12 R6, merge-patch): `RoleAssignment` = đặt, `null` = xoá phần đã sửa
 * (về mặc định 01 §3.3), vai trò vắng = giữ nguyên.
 */
export function patchAgents(current: AppSettings['agents'], patch: NonNullable<SettingsPatch['agents']>): AppSettings['agents'] {
  const roles = new Map<string, unknown>(Object.entries(current.roles));
  for (const [role, value] of Object.entries(patch.roles ?? {})) {
    if (value === null) roles.delete(role);
    else if (value !== undefined) roles.set(role, value);
  }
  return { ...current, roles: Object.fromEntries(roles) as AppSettings['agents']['roles'] };
}

/** Trần khoá của `SettingsChangedPayloadSchema` dạng `{keys}`. */
const KEYS_PER_EVENT = 50;
const GUARD_FIELDS = ['match', 'run', 'mode', 'timeout', 'enabled'] as const;

/**
 * Khoá `settings_changed` cho thay đổi guard cấp app (F12 R17): `security.guards.<tên>.added` / `.removed` / `.<trường đã
 * đổi>`, và `security.guards.order` khi các guard còn lại đổi thứ tự. Không đổi gì → rỗng (không ghi event).
 * Payload của contracts chưa có dạng giá trị cũ / mới cho guard, nên chỉ ghi được khoá (T-12-26, chờ PR contracts).
 */
function guardChangeKeys(before: readonly AppGuard[], after: readonly AppGuard[]): string[] {
  const old = new Map(before.map((g) => [g.name, g]));
  const now = new Set(after.map((g) => g.name));
  const keys = before.filter((g) => !now.has(g.name)).map((g) => `${g.name}.removed`);
  for (const g of after) {
    const b = old.get(g.name);
    if (!b) keys.push(`${g.name}.added`);
    else keys.push(...GUARD_FIELDS.filter((f) => JSON.stringify(b[f]) !== JSON.stringify(g[f])).map((f) => `${g.name}.${f}`));
  }
  const kept = after.filter((g) => old.has(g.name)).map((g) => g.name);
  if (before.filter((g) => now.has(g.name)).some((g, i) => g.name !== kept[i])) keys.push('order');
  return keys.map((k) => `security.guards.${k}`);
}

/** Payload `settings_changed` cho thay đổi bảo mật cấp app: `readScope` kèm giá trị cũ / mới, guard theo khoá. */
function securityChanges(before: AppSettings['security'], after: AppSettings['security']): SettingsChangedPayload[] {
  const out: SettingsChangedPayload[] = [];
  if (before.readScope !== after.readScope) out.push({ key: 'security.readScope', before: before.readScope, after: after.readScope });
  const keys = guardChangeKeys(before.guards, after.guards);
  for (let i = 0; i < keys.length; i += KEYS_PER_EVENT) out.push({ keys: keys.slice(i, i + KEYS_PER_EVENT) });
  return out;
}

export function createSettingsStore(services: Pick<KernelServices, 'db' | 'events'>, opts: SettingsStoreOptions = {}): SettingsStore {
  const { db, events } = services;
  const defaults = () => defaultSettings(opts.systemLocales ?? processLocales());

  /** Dòng đã lưu theo nhóm; nhóm hỏng (JSON lỗi / sai schema sau khi nâng cấp) → bỏ, dùng mặc định. */
  function readStored(): Partial<Record<StoredGroup, Record<string, unknown>>> {
    const out: Partial<Record<StoredGroup, Record<string, unknown>>> = {};
    for (const row of db.prepare(SELECT_SQL).all<{ key: string; valueJson: string }>()) {
      if (!(STORED_SETTINGS_GROUPS as readonly string[]).includes(row.key)) continue;
      try {
        const v: unknown = JSON.parse(row.valueJson);
        if (isRecord(v)) out[row.key as StoredGroup] = v;
      } catch {
        // bỏ qua dòng hỏng
      }
    }
    return out;
  }

  function merge(base: AppSettings, stored: Partial<Record<StoredGroup, Record<string, unknown>>>): AppSettings {
    const merged: AppSettings = { ...base };
    for (const g of STORED_SETTINGS_GROUPS) {
      const s = stored[g];
      if (!s) continue;
      const candidate = { ...merged, [g]: { ...base[g], ...s } };
      const parsed = AppSettingsSchema.safeParse(candidate);
      // Nhóm không hợp lệ (ví dụ khoá cũ đã bỏ) → giữ mặc định của nhóm đó, không làm hỏng cả settings.
      if (parsed.success) Object.assign(merged, { [g]: parsed.data[g] });
    }
    return merged;
  }

  function get(): AppSettings {
    return merge(defaults(), readStored());
  }

  function update(patch: SettingsPatch, actor: 'user' | 'system' = 'user'): AppSettings {
    const apply = (): { before: AppSettings; after: AppSettings } => {
      const before = get();
      const next: AppSettings = { ...before };
      for (const g of STORED_SETTINGS_GROUPS) {
        const p = patch[g];
        if (p) Object.assign(next, { [g]: { ...before[g], ...p } });
      }
      // Hai nhóm gộp sâu hơn một mức: `agents` theo vai trò, `ui.projectWindows` theo project (F16 R25).
      if (patch.agents) next.agents = patchAgents(before.agents, patch.agents);
      if (patch.ui) next.ui = applyUiPatch(before.ui, patch.ui);
      const parsed = AppSettingsSchema.safeParse(next);
      if (!parsed.success) throw invalidSettings(parsed.error.issues);
      const after = parsed.data;
      const keyEnv = patch.decisions?.keyEnv;
      if (keyEnv !== undefined) checkKeyEnv(keyEnv, decisionsSettings(before), opts.env ?? process.env);
      const stmt = db.prepare(UPSERT_SQL);
      for (const g of STORED_SETTINGS_GROUPS) {
        if (patch[g]) stmt.run(g, JSON.stringify(after[g]));
      }
      return { before, after };
    };
    // Đổi phạm vi đọc / guard là thay đổi bảo mật → ghi `settings_changed` cùng transaction (F12 R15, R17, AC-12-11, INV-03).
    const cur = get().security;
    if (patch.security && securityChanges(cur, { ...cur, ...patch.security }).length > 0) {
      return events.transact((emit) => {
        const { before, after } = apply();
        for (const payload of securityChanges(before.security, after.security)) emit({ type: 'settings_changed', actor, payload });
        return after;
      });
    }
    return db.tx(() => apply().after);
  }

  function writeBoard(patch: Partial<BoardSettings>): void {
    db.tx(() => {
      const board = BoardSettingsSchema.parse({ ...DEFAULT_BOARD_SETTINGS, ...get().board, ...patch });
      db.prepare(UPSERT_SQL).run('board', JSON.stringify(board));
    });
  }

  return { get, update, writeBoard };
}

export interface SettingsHandlerOptions extends SettingsStoreOptions {
  /**
   * Kiểm `agents.roles` của patch trước khi ghi (AC-06-11, T-06-32): ném → không ghi gì. engine-host nối `implementerChainCheck`
   * của service-agents (package này không biết provider); vắng = không kiểm, resolve vẫn loại provider không hợp vai trò.
   */
  checkRoles?: ((roles: NonNullable<NonNullable<SettingsPatch['agents']>['roles']>, field: string) => Promise<void>) | undefined;
  /** Gọi sau khi `settings.update` đã ghi nhóm `board` (F17: đổi địa chỉ trạm thì hỏi lại trạm ngay). */
  onBoardEdited?: (() => void) | undefined;
}

/** Đăng ký `settings.get` / `settings.update` (README §5). */
export function registerSettingsHandlers(router: KernelRouter, opts: SettingsHandlerOptions = {}): void {
  const store = createSettingsStore(router.services, opts);
  router.handle('settings.get', () => settingsView(store.get()));
  router.handle('settings.update', async (patch) => {
    if (patch.agents?.roles) await opts.checkRoles?.(patch.agents.roles, 'agents.roles');
    const after = store.update(patch);
    if (patch.board) opts.onBoardEdited?.();
    return after;
  });
}
