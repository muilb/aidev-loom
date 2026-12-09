// Cài đặt cấp app (02 §12, F12 §4.2–4.5, F16 §6): schema `.strict()` — key lạ → `invalid_input` (AC-12-04).
// Không chứa giá trị bí mật (khoá API, khoá HMAC): `settings.get` trả nguyên object này.
import { z } from 'zod';
import { AGENT_ROLES, RoleAssignmentSchema } from './agent.ts';
import { IdSchema } from './common.ts';
import { WorkflowIdSchema } from './workflow.ts';

export const LOCALES = ['vi', 'ja'] as const;
export const LocaleSchema = z.enum(LOCALES);
export type Locale = z.infer<typeof LocaleSchema>;

/** 7 màn của thanh icon (F16 R2). */
export const SCREENS = ['sessions', 'workflows', 'projects', 'memory', 'audit', 'needs-you', 'settings'] as const;
export const ScreenSchema = z.enum(SCREENS);
export type Screen = z.infer<typeof ScreenSchema>;

/** Tab chi tiết project (F12 R23). */
export const PROJECT_TABS = ['overview', 'checks', 'workflows', 'memory', 'agent', 'security', 'team', 'large-repo'] as const;
export const ProjectTabSchema = z.enum(PROJECT_TABS);

/** Danh mục Settings (F12 §5). */
export const SETTINGS_CATEGORIES = ['general', 'agent', 'jev', 'limits', 'security'] as const;
export const SettingsCategorySchema = z.enum(SETTINGS_CATEGORIES);

/** Giới hạn scheduler (02 §14.1, F12 R8). */
export const SCHEDULER_LIMITS = { min: 1, max: 8, defaultMaxParallel: 2, defaultMaxPerProject: 2, defaultMaxConcurrent: 2 } as const;
const slots = z.number().int().min(SCHEDULER_LIMITS.min).max(SCHEDULER_LIMITS.max);

/** Budget mặc định cố định ở Phase 1 (02 §14.2, Q4). `minutes: null` = không giới hạn. */
export const DEFAULT_CHAT_BUDGET = { tokens: 300_000, turns: 40, minutes: null } as const;
/** Trần app — áp cho TỪNG session (02 §14.2). */
export const APP_BUDGET_CAP = { tokens: 2_000_000, turns: 200, minutes: 240 } as const;
/** Trần cây: cha `fanout` + mọi con (02 §14.2, F11 R7; Phase 4). Phút không cộng dồn nên không có ở đây. */
export const TREE_BUDGET_CAP = { tokens: 20_000_000, turns: 2_000 } as const;

const budget = z.strictObject({
  tokens: z.number().int().positive(),
  turns: z.number().int().positive(),
  minutes: z.number().int().positive().nullable(),
});
const treeBudget = z.strictObject({ tokens: z.number().int().positive(), turns: z.number().int().positive() });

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

export const AgentSettingsSchema = z.strictObject({
  /** Chuỗi agent theo vai trò gốc cấp app (F12 R6); vắng = mặc định built-in (01 §3.3). */
  roles: z.partialRecord(z.enum(AGENT_ROLES), RoleAssignmentSchema),
});

export const SecuritySettingsSchema = z.strictObject({ readScope: z.enum(['worktree', 'unrestricted']) });

const sidebar = z.strictObject({ width: z.number().int().min(200).max(480), hidden: z.boolean() });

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
});
export type UiSettings = z.infer<typeof UiSettingsSchema>;

export const AppSettingsSchema = z.strictObject({
  general: GeneralSettingsSchema,
  limits: LimitsSettingsSchema,
  /** Phase 1: chỉ đọc (khoá, chưa có UI sửa — 02 §14.2). */
  /** `chat` = mặc định của chat; `session` = trần từng session; `tree` = trần cây fanout (F12 R9). */
  budget: z.strictObject({ chat: budget, session: budget, tree: treeBudget }),
  agents: AgentSettingsSchema,
  security: SecuritySettingsSchema,
  ui: UiSettingsSchema,
});
export type AppSettings = z.infer<typeof AppSettingsSchema>;

/**
 * Input `settings.update`: mỗi nhóm một phần, mỗi khoá tuỳ chọn; key lạ → `invalid_input` (AC-12-04).
 * `budget` không có ở đây (Phase 1 khoá). Đổi `security.readScope` → engine ghi `settings_changed` (F12 R15).
 */
export const SettingsPatchSchema = z
  .strictObject({
    general: GeneralSettingsSchema.partial().optional(),
    limits: LimitsSettingsSchema.partial().optional(),
    agents: AgentSettingsSchema.partial().optional(),
    security: SecuritySettingsSchema.partial().optional(),
    ui: UiSettingsSchema.partial().optional(),
  })
  .refine((p) => Object.values(p).some((g) => g !== undefined && Object.keys(g).length > 0), { message: 'empty_patch' });
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>;
