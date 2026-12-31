// Cài đặt cấp app (02 §12, F12 §4.2–4.5, F16 §6): schema `.strict()` — key lạ → `invalid_input` (AC-12-04).
// Không chứa giá trị bí mật (khoá API, khoá HMAC): `settings.get` trả nguyên object này.
import { z } from 'zod';
import { AGENT_ROLES, type AgentRole, type RoleAssignment, RoleAssignmentSchema } from './agent.ts';
import { ATTACHMENT_LIMITS } from './attachment.ts';
import { DecisionsAppSettingsPatchSchema, DecisionsAppSettingsSchema, ProjectDecisionsSettingsSchema } from './api/decisions.ts';
import { CARD_COLUMNS } from './board/card.ts';
import { BoardSettingsPatchSchema, BoardSettingsSchema } from './board/settings.ts';
import { IdSchema } from './common.ts';
import { AppGuardSchema, uniqueGuardNames } from './guard.ts';
import { AppRoleDefinitionSchema } from './roles.ts';
import { WorkflowIdSchema, WorkflowSourceSchema } from './workflow.ts';

export const LOCALES = ['vi', 'ja'] as const;
export const LocaleSchema = z.enum(LOCALES);
export type Locale = z.infer<typeof LocaleSchema>;

/** Các màn của thanh icon (F16 R2). `board`: Bảng việc (F17). */
export const SCREENS = ['sessions', 'workflows', 'projects', 'memory', 'audit', 'board', 'needs-you', 'settings'] as const;
export const ScreenSchema = z.enum(SCREENS);
export type Screen = z.infer<typeof ScreenSchema>;

/** Tab chi tiết project (F12 R23). */
export const PROJECT_TABS = ['overview', 'checks', 'workflows', 'memory', 'agent', 'security', 'team', 'large-repo'] as const;
export const ProjectTabSchema = z.enum(PROJECT_TABS);

/** Danh mục Settings (F12 §5). `station`: Trạm của bảng việc nhóm (F12 §4.6, F17). */
export const SETTINGS_CATEGORIES = ['general', 'agent', 'jev', 'limits', 'security', 'station'] as const;
export const SettingsCategorySchema = z.enum(SETTINGS_CATEGORIES);

/** Giới hạn scheduler (02 §14.1, F12 R8). */
export const SCHEDULER_LIMITS = { min: 1, max: 8, defaultMaxParallel: 2, defaultMaxPerProject: 2, defaultMaxConcurrent: 2 } as const;
const slots = z.number().int().min(SCHEDULER_LIMITS.min).max(SCHEDULER_LIMITS.max);

/** Budget mặc định cố định ở Phase 1 (02 §14.2, Q4). `minutes: null` = không giới hạn. */
export const DEFAULT_CHAT_BUDGET = { tokens: 300_000, turns: 40, minutes: null } as const;
/** Trần app mặc định — áp cho TỪNG session (02 §14.2); người dùng đổi trong Settings (`budget.session`) tới trần cứng. */
export const APP_BUDGET_CAP = { tokens: 2_000_000, turns: 200, minutes: 240 } as const;
/**
 * Trần cứng của trần session (02 §14.2, F12 R9, Owner chốt 2026-12-16): token nâng được tới 10 000 000; phút luôn có
 * giới hạn, không quá 240; lượt giữ 200 tới khi Owner quyết.
 */
export const SESSION_BUDGET_HARD_CAP = { tokens: 10_000_000, turns: 200, minutes: 240 } as const;
/** Trần cây: cha `fanout` + mọi con (02 §14.2, F11 R7; Phase 4). Phút không cộng dồn nên không có ở đây. */
export const TREE_BUDGET_CAP = { tokens: 20_000_000, turns: 2_000 } as const;

const budget = z.strictObject({
  tokens: z.number().int().positive(),
  turns: z.number().int().positive(),
  minutes: z.number().int().positive().nullable(),
});
const treeBudget = z.strictObject({ tokens: z.number().int().positive(), turns: z.number().int().positive() });

type BudgetValue = z.infer<typeof budget>;
const within = (v: number | null, cap: number | null): boolean => v === null || cap === null || v <= cap;
const fits = (b: BudgetValue, cap: { tokens: number; turns: number; minutes: number | null }): boolean =>
  b.tokens <= cap.tokens && b.turns <= cap.turns && within(b.minutes, cap.minutes);

/**
 * Nhóm `budget` (F12 R9, 02 §14.2): `chat` = mặc định của chat, `session` = trần từng session, `tree` = trần cây fanout.
 * Mặc định ≤ trần: `chat` ≤ `session` ≤ `SESSION_BUDGET_HARD_CAP`; `tree` ≤ `TREE_BUDGET_CAP` và không nhỏ hơn trần một session.
 * `minutes: null` ở `chat` = không đặt giới hạn riêng (trần `session` vẫn áp). `session.minutes` phải có giá trị và
 * ≤ 240 (trần app có phút, nên trần session không được bỏ giới hạn phút).
 */
export const BudgetSettingsSchema = z
  .strictObject({ chat: budget, session: budget, tree: treeBudget })
  .refine((b) => fits(b.session, SESSION_BUDGET_HARD_CAP) && b.session.minutes !== null, { message: 'budget_over_cap', path: ['session'] })
  .refine((b) => fits(b.chat, b.session), { message: 'budget_over_cap', path: ['chat'] })
  .refine((b) => b.tree.tokens <= TREE_BUDGET_CAP.tokens && b.tree.turns <= TREE_BUDGET_CAP.turns, { message: 'budget_over_cap', path: ['tree'] })
  .refine((b) => b.tree.tokens >= b.session.tokens && b.tree.turns >= b.session.turns, { message: 'tree_below_session', path: ['tree'] });
export type BudgetSettings = z.infer<typeof BudgetSettingsSchema>;
/** `settings.update` nhóm `budget`: thay nguyên từng mục (`chat`, `session`, `tree`); engine kiểm lại cả nhóm sau khi gộp. */
export const BudgetSettingsPatchSchema = z.strictObject({ chat: budget, session: budget, tree: treeBudget }).partial();

export const GeneralSettingsSchema = z.strictObject({
  language: LocaleSchema,
  theme: z.enum(['light', 'dark', 'system']),
  notifications: z.boolean(),
  /** "Hiện nhãn dưới icon" (F16 R2). */
  iconLabels: z.boolean(),
  /** "Khi đóng cửa sổ" (F16 R17). */
  closeAction: z.enum(['tray', 'quit']),
});

export const LimitsSettingsSchema = z.strictObject({
  maxParallel: slots,
  maxPerProject: slots,
  providers: z.record(z.string().regex(/^[a-z][a-z0-9-]{1,30}$/), z.strictObject({ maxConcurrent: slots })),
});

/** Tối đa vai trò tuỳ chỉnh cấp app (như `.aidev/roles.yaml`). */
export const CUSTOM_ROLES_MAX = 50;

export const AgentSettingsSchema = z.strictObject({
  /** Chuỗi agent theo vai trò gốc cấp app (F12 R6); vắng = mặc định built-in (01 §3.3). */
  roles: z.partialRecord(z.enum(AGENT_ROLES), RoleAssignmentSchema),
  /**
   * Vai trò tuỳ chỉnh cấp app (F12 R6c, 01 §3.3). Chỉ sửa qua `role.save` / `role.remove` (kiểm `base` không đổi), không
   * qua `settings.update`. Vắng ở dữ liệu cũ = rỗng.
   */
  customRoles: z
    .array(AppRoleDefinitionSchema)
    .max(CUSTOM_ROLES_MAX)
    .refine((rs) => new Set(rs.map((r) => r.id)).size === rs.length, { message: 'duplicate_role_id' })
    .optional(),
});

export const SecuritySettingsSchema = z.strictObject({
  readScope: z.enum(['worktree', 'unrestricted']),
  /** Guard cấp app theo thứ tự chạy (02 §7.3 bước 4, F12 R17); chạy trước guard của project. Mặc định rỗng. */
  guards: uniqueGuardNames(AppGuardSchema),
});

/**
 * `settings.update` nhóm `agents` (F12 R6): merge-patch theo vai trò — có `RoleAssignment` = đặt vai trò đó, `null` =
 * xoá phần đã sửa (về mặc định, nút "Về mặc định"), vai trò vắng = giữ nguyên. UI không cần gửi cả map.
 */
export const AgentSettingsPatchSchema = z.strictObject({
  roles: z.partialRecord(z.enum(AGENT_ROLES), RoleAssignmentSchema.nullable()).optional(),
});

/** Xoá thân transcript theo tuổi (F13 R9, plan F13 §5): tắt mặc định; `days` ≥ 7 (ngưỡng nén cố định của R9). */
export const PURGE_TRANSCRIPT_DAYS = { min: 7, max: 3650, default: 90 } as const;
/** Dọn đính kèm khi session đã kết thúc quá số ngày này (F18 R19); luôn cần người dùng xem trước và xác nhận. */
export const ATTACHMENT_KEEP_DAYS = { min: 1, max: 3650, default: ATTACHMENT_LIMITS.keepDays } as const;
export const RetentionSettingsSchema = z.strictObject({
  purgeTranscripts: z.strictObject({
    enabled: z.boolean(),
    days: z.number().int().min(PURGE_TRANSCRIPT_DAYS.min).max(PURGE_TRANSCRIPT_DAYS.max),
  }),
  /** Vắng = `ATTACHMENT_KEEP_DAYS.default`: cài đặt lưu trước F18. */
  attachments: z.strictObject({ days: z.number().int().min(ATTACHMENT_KEEP_DAYS.min).max(ATTACHMENT_KEEP_DAYS.max) }).optional(),
});
export type RetentionSettings = z.infer<typeof RetentionSettingsSchema>;
export const DEFAULT_RETENTION_SETTINGS: RetentionSettings = { purgeTranscripts: { enabled: false, days: PURGE_TRANSCRIPT_DAYS.default }, attachments: { days: ATTACHMENT_KEEP_DAYS.default } };

const sidebar = z.strictObject({ width: z.number().int().min(200).max(480), hidden: z.boolean() });

/** Tối đa mục `ui.projectWindows` (bằng trần `collapsedProjects`). */
export const PROJECT_WINDOWS_MAX = 500;
/** Trần số project nhớ cột ẩn ở `ui.board` (F17 §5); màn bỏ project đã gỡ khi lưu. */
export const HIDDEN_COLUMNS_PROJECTS_MAX = 500;

/**
 * Các cột đang ẩn của Bảng việc (F17 §5); mảng rỗng = mở cả năm cột. Luôn còn ít nhất một cột mở nên không nhận đủ năm.
 */
export const HiddenBoardColumnsSchema = z
  .array(z.enum(CARD_COLUMNS))
  .max(CARD_COLUMNS.length - 1)
  .refine((v) => new Set(v).size === v.length, { message: 'duplicate_column' });
export type HiddenBoardColumns = z.infer<typeof HiddenBoardColumnsSchema>;

/**
 * Cửa sổ riêng của một project (F16 §4.9, R25). Vị trí cùng dạng với `ui.*` của cửa sổ chính, bỏ `projectId` vì cửa sổ
 * khoá theo một project; khoá vị trí vắng = mặc định.
 */
export const ProjectWindowSchema = z.strictObject({
  /** Cửa sổ đang mở (F16 R25): lúc khởi động mở lại các mục `true`. Người dùng tự đóng → `false`, vị trí vẫn giữ. */
  open: z.boolean(),
  /** Cửa sổ project không có màn Settings (F16 R24). */
  lastScreen: ScreenSchema.exclude(['settings']).optional(),
  sidebar: z.partialRecord(ScreenSchema, sidebar).optional(),
  sessions: z.strictObject({ view: z.enum(['empty', 'session', 'chats']), openSessionId: IdSchema.nullable() }).optional(),
  projects: z.strictObject({ tab: ProjectTabSchema }).optional(),
  workflows: z.strictObject({ workflow: z.strictObject({ source: WorkflowSourceSchema, id: WorkflowIdSchema }).nullable() }).optional(),
  /** Bảng việc của cửa sổ này (F17 §5); vắng = mở cả năm cột. */
  board: z.strictObject({ hiddenColumns: HiddenBoardColumnsSchema }).optional(),
});
export type ProjectWindow = z.infer<typeof ProjectWindowSchema>;

const projectWindowsMax = (v: object): boolean => Object.keys(v).length <= PROJECT_WINDOWS_MAX;

/** Trạng thái bố cục (F16 §6, R3, R4, R10; F01 R3; F02 R3). Chỉ UI đọc / ghi. */
export const UiSettingsSchema = z.strictObject({
  lastScreen: ScreenSchema,
  selectedProjectId: IdSchema.nullable(),
  sidebar: z.partialRecord(ScreenSchema, sidebar),
  /** Thư mục project đang thu gọn trong cây (AC-01-08). */
  collapsedProjects: z.array(IdSchema).max(500),
  sessions: z.strictObject({ view: z.enum(['empty', 'session', 'chats']), openSessionId: IdSchema.nullable() }),
  projects: z.strictObject({ projectId: IdSchema.nullable(), tab: ProjectTabSchema }),
  settings: z.strictObject({ category: SettingsCategorySchema }),
  /** Workflow dùng lần gần nhất theo project; khoá `none` = không có project (F02 R3, AC-02-09). */
  lastWorkflow: z.partialRecord(z.union([IdSchema, z.literal('none')]), WorkflowIdSchema),
  /**
   * Vị trí của các màn Phase 2 (F16 R4). Khuôn chung `projectId`: `null` = theo project đang chọn (R5); đổi project
   * trong màn không đổi `selectedProjectId` (AC-16-03). `workflows.workflow`: workflow đang xem (F05; `source` để xem
   * cả dòng bị che).
   */
  workflows: z.strictObject({
    projectId: IdSchema.nullable(),
    workflow: z.strictObject({ source: WorkflowSourceSchema, id: WorkflowIdSchema }).nullable(),
  }),
  memory: z.strictObject({ projectId: IdSchema.nullable() }),
  audit: z.strictObject({ projectId: IdSchema.nullable() }),
  /**
   * Màn Bảng việc (F17 §5), cùng khuôn `projectId`; vắng = chưa mở màn này lần nào, coi như `null`.
   * `hiddenColumns`: cột đang ẩn theo từng project; project vắng = mở cả năm cột.
   */
  board: z
    .strictObject({
      projectId: IdSchema.nullable(),
      hiddenColumns: z
        .partialRecord(IdSchema, HiddenBoardColumnsSchema)
        .refine((v) => Object.keys(v).length <= HIDDEN_COLUMNS_PROJECTS_MAX, { message: 'too_many_projects' })
        .optional(),
    })
    .optional(),
  /** Cửa sổ theo project, khoá = `projectId` (F16 R25); vắng = chưa mở cửa sổ project nào. */
  projectWindows: z
    .partialRecord(IdSchema, ProjectWindowSchema)
    .refine(projectWindowsMax, { message: 'too_many_project_windows' })
    .optional(),
});
export type UiSettings = z.infer<typeof UiSettingsSchema>;

/**
 * `settings.update` nhóm `ui`: khoá có mặt = thay cả khoá, riêng `projectWindows` là merge-patch theo project rồi theo
 * từng khoá, để nhiều cửa sổ cùng lưu không ghi đè nhau (F16 R25): project vắng = giữ nguyên, `null` = xoá mục (gỡ
 * project), khoá vắng = giữ nguyên. Mục chưa có mà patch không gửi `open` → `open: false`.
 */
export const UiSettingsPatchSchema = UiSettingsSchema.partial().extend({
  projectWindows: z
    .partialRecord(IdSchema, ProjectWindowSchema.partial().nullable())
    .refine(projectWindowsMax, { message: 'too_many_project_windows' })
    .optional(),
});
export type UiSettingsPatch = z.infer<typeof UiSettingsPatchSchema>;

/** Áp patch nhóm `ui` theo quy tắc ở `UiSettingsPatchSchema`; không sửa `current`. */
export function applyUiPatch(current: UiSettings, patch: UiSettingsPatch): UiSettings {
  const { projectWindows, ...rest } = patch;
  const next: UiSettings = { ...current, ...rest };
  if (!projectWindows) return next;
  const windows = new Map(Object.entries(current.projectWindows ?? {}));
  for (const [id, value] of Object.entries(projectWindows)) {
    if (value === null) windows.delete(id);
    else if (value !== undefined) windows.set(id, { open: false, ...windows.get(id), ...value });
  }
  return { ...next, projectWindows: Object.fromEntries(windows) };
}

export const AppSettingsSchema = z.strictObject({
  general: GeneralSettingsSchema,
  limits: LimitsSettingsSchema,
  /** `chat` = mặc định của chat; `session` = trần từng session; `tree` = trần cây fanout (F12 R9). */
  budget: BudgetSettingsSchema,
  agents: AgentSettingsSchema,
  security: SecuritySettingsSchema,
  ui: UiSettingsSchema,
  /** Decision provider Jev (02 §12, F14 R1–R3, R10); vắng = `DEFAULT_DECISIONS_APP_SETTINGS`. */
  decisions: DecisionsAppSettingsSchema.optional(),
  /** Giữ và dọn dữ liệu (F13 R9); vắng = `DEFAULT_RETENTION_SETTINGS`. */
  retention: RetentionSettingsSchema.optional(),
  /** Trạm và giới hạn nhận việc (F12 R26); vắng = `DEFAULT_BOARD_SETTINGS`. */
  board: BoardSettingsSchema.optional(),
});
export type AppSettings = z.infer<typeof AppSettingsSchema>;

/**
 * Input `settings.update`: mỗi nhóm một phần, mỗi khoá tuỳ chọn; key lạ → `invalid_input` (AC-12-04).
 * Đổi `security.readScope` → engine ghi `settings_changed` (F12 R15, `SettingsChangedPayloadSchema`).
 */
export const SettingsPatchSchema = z
  .strictObject({
    general: GeneralSettingsSchema.partial().optional(),
    limits: LimitsSettingsSchema.partial().optional(),
    budget: BudgetSettingsPatchSchema.optional(),
    agents: AgentSettingsPatchSchema.optional(),
    security: SecuritySettingsSchema.partial().optional(),
    ui: UiSettingsPatchSchema.optional(),
    decisions: DecisionsAppSettingsPatchSchema.optional(),
    /** Gửi cả `purgeTranscripts` (hai khoá) khi đổi. */
    retention: RetentionSettingsSchema.partial().optional(),
    board: BoardSettingsPatchSchema.optional(),
  })
  .refine((p) => Object.values(p).some((g) => g !== undefined && Object.keys(g).length > 0), { message: 'empty_patch' });
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;

// ───────────────────────── Event `settings_changed` ─────────────────────────

const ReadScopeSchema = z.enum(['worktree', 'unrestricted']);
/** Tối đa khoá trong một `settings_changed {keys}`. */
const SETTINGS_CHANGED_KEYS_MAX = 50;

/**
 * Payload `settings_changed` (F12 R15, R16, R19; AC-12-11, AC-12-15). Thay đổi bảo mật / gửi dữ liệu ra ngoài ghi giá trị
 * cũ và mới:
 * - `security.readScope` cấp app;
 * - `project.readScope` (`null` = theo app), `project.allowUnscopedProviders`, `project.decisions` theo project.
 *
 * Thay đổi khác chỉ ghi tên khoá (`{keys}`, ví dụ `role.save` / `role.remove` ở T-12-19: `agents.customRoles.<id>`).
 */
export const SettingsChangedPayloadSchema = z.union([
  z.strictObject({ key: z.literal('security.readScope'), before: ReadScopeSchema, after: ReadScopeSchema }),
  z.strictObject({
    projectId: IdSchema,
    key: z.literal('project.readScope'),
    before: ReadScopeSchema.nullable(),
    after: ReadScopeSchema.nullable(),
  }),
  z.strictObject({ projectId: IdSchema, key: z.literal('project.allowUnscopedProviders'), before: z.boolean(), after: z.boolean() }),
  z.strictObject({
    projectId: IdSchema,
    key: z.literal('project.decisions'),
    before: ProjectDecisionsSettingsSchema,
    after: ProjectDecisionsSettingsSchema,
  }),
  z.strictObject({ keys: z.array(z.string().min(1).max(200)).min(1).max(SETTINGS_CHANGED_KEYS_MAX) }),
]);
export type SettingsChangedPayload = z.infer<typeof SettingsChangedPayloadSchema>;

/**
 * Chuỗi agent mặc định built-in theo vai trò (01 §3.3). "codex/(model mặc định của Codex)" ghi là alias `default`
 * (spec chưa nêu id; provider-codex cần trả alias này trong `listModels()`). kernel/agents resolve theo bảng này.
 */
export const DEFAULT_ROLE_ASSIGNMENTS: Readonly<Record<AgentRole, RoleAssignment>> = {
  implementer: { chain: [{ provider: 'claude', model: 'opus' }, { provider: 'claude', model: 'sonnet' }] },
  reviewer: {
    chain: [{ provider: 'codex', model: 'default' }, { provider: 'claude', model: 'opus' }, { provider: 'claude', model: 'sonnet' }],
    diversity: 'model',
  },
  planner: { chain: [{ provider: 'claude', model: 'opus' }, { provider: 'codex', model: 'default' }, { provider: 'claude', model: 'sonnet' }] },
  assistant: { chain: [{ provider: 'claude', model: 'sonnet' }, { provider: 'claude', model: 'opus' }, { provider: 'codex', model: 'default' }] },
};

/** Vai trò đang dùng mặc định built-in hay đã sửa ở Settings (F12 R6, AC-12-40). */
export const ROLE_SOURCES = ['default', 'custom'] as const;

/**
 * Output `settings.get` (02 §11, F12 R6): `AppSettings` + `agentDefaults` chỉ đọc (đủ mọi vai trò) + cờ mặc định / đã
 * sửa theo vai trò. `settings.update` vẫn trả `AppSettings`.
 */
export const SettingsViewSchema = AppSettingsSchema.extend({
  agentDefaults: z.strictObject({ roles: z.record(z.enum(AGENT_ROLES), RoleAssignmentSchema) }),
  agentRoleSources: z.record(z.enum(AGENT_ROLES), z.enum(ROLE_SOURCES)),
});
export type SettingsView = z.infer<typeof SettingsViewSchema>;

/** Dựng output `settings.get` từ cài đặt đã lưu: vai trò có trong `agents.roles` = `custom`. */
export function settingsView(settings: AppSettings): SettingsView {
  const roles = { ...DEFAULT_ROLE_ASSIGNMENTS };
  const sources = Object.fromEntries(AGENT_ROLES.map((r) => [r, settings.agents.roles[r] ? 'custom' : 'default'])) as SettingsView['agentRoleSources'];
  return { ...settings, agentDefaults: { roles }, agentRoleSources: sources };
}
