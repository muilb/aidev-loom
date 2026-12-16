// API và cài đặt F14 (spec §6, 02 §11, §12; F12 R18–R21): `decisions.list`, `decisions.status`, `decision.test`;
// nhóm `decisions` cấp app (profile, model ghim, timeout, `maxStateChars`) và cấp project (`on|off`, `shadow`).
import { z } from 'zod';
import { CursorSchema, IdSchema, TimestampSchema, limitSchema, pageSchema } from '../common.ts';
import {
  DECIDE_THRESHOLD_RANGE,
  DecideQuestionSchema,
  DecisionPointSchema,
  DecisionRecordErrorSchema,
  DecisionSourceSchema,
  DecisionUsageTotalsSchema,
  EscalateCauseSchema,
} from '../decide.ts';
import { endpoint, EmptyInputSchema } from './endpoint.ts';

// ───────────────────────── Cài đặt ─────────────────────────

/** Profile endpoint Jev (F14 R1, ADR-010): `typesafe` mặc định; `aimlapi` dự phòng (`verified: false`). */
export const DECISION_PROFILES = ['typesafe', 'aimlapi'] as const;
export const DecisionProfileSchema = z.enum(DECISION_PROFILES);
export type DecisionProfile = z.infer<typeof DecisionProfileSchema>;

/** Bản model ghim theo profile (R3): tên rút gọn (`jev-1.14`) hay alias (`jev-latest`) không hợp lệ ở cấu hình. */
export const PINNED_MODEL_PATTERNS: Readonly<Record<DecisionProfile, RegExp>> = {
  typesafe: /^jev-\d+\.\d+\.\d+$/,
  aimlapi: /^typesafe\/jev-\d+\.\d+(\.\d+)?$/,
};
/** Giới hạn ký tự của state (R10): mặc định 60 000, chỉnh được ≤ 100 000. */
export const DECISION_STATE_CHARS = { min: 1000, max: 100_000, default: 60_000 } as const;
/** Timeout tổng của một lần hỏi, gồm thử lại trong provider (R7, R8): 5–30 s, mặc định 15 (F12 R18). */
export const DECISION_TIMEOUT_MS = { min: 5000, max: 30_000, default: 15_000 } as const;

/** Nhóm `decisions` của cài đặt app (02 §12). Không chứa khoá: khoá chỉ đọc từ biến môi trường (R2). */
const decisionsAppSettingsShape = {
  profile: DecisionProfileSchema,
  model: z.string().min(1).max(200),
  timeoutMs: z.number().int().min(DECISION_TIMEOUT_MS.min).max(DECISION_TIMEOUT_MS.max),
  maxStateChars: z.number().int().min(DECISION_STATE_CHARS.min).max(DECISION_STATE_CHARS.max),
};
export const DecisionsAppSettingsSchema = z
  .strictObject(decisionsAppSettingsShape)
  .refine((s) => PINNED_MODEL_PATTERNS[s.profile].test(s.model), { message: 'model_not_pinned', path: ['model'] });
export type DecisionsAppSettings = z.infer<typeof DecisionsAppSettingsSchema>;
/** `settings.update` nhóm `decisions`: từng khoá tuỳ chọn; engine kiểm lại cả nhóm sau khi gộp (model phải ghim). */
export const DecisionsAppSettingsPatchSchema = z.strictObject(decisionsAppSettingsShape).partial();

export const DEFAULT_DECISIONS_APP_SETTINGS: DecisionsAppSettings = {
  profile: 'typesafe',
  model: 'jev-1.14.0',
  timeoutMs: DECISION_TIMEOUT_MS.default,
  maxStateChars: DECISION_STATE_CHARS.default,
};

/**
 * Phần `decisions` của cài đặt project (02 §12 `projects.settings_json`, chỉ UI, không đọc từ repo; F12 R19):
 * `mode` = `decisions: on|off` (mặc định off, INV-17), `shadow` = `decisions.shadow`.
 */
export const ProjectDecisionsSettingsSchema = z.strictObject({ mode: z.enum(['on', 'off']), shadow: z.boolean() });
export type ProjectDecisionsSettings = z.infer<typeof ProjectDecisionsSettingsSchema>;
export const DEFAULT_PROJECT_DECISIONS_SETTINGS: ProjectDecisionsSettings = { mode: 'off', shadow: false };

/**
 * Trạng thái Jev thực tế của project (như `workflow.preview.decisions`): ràng buộc nhóm `restrict.decisions: deny`
 * (02 §12.1) hay `mode: off` → `off`; bật mà `shadow` → `shadow`.
 */
export function effectiveDecisionsMode(s: ProjectDecisionsSettings, teamDenied = false): 'off' | 'on' | 'shadow' {
  if (teamDenied || s.mode === 'off') return 'off';
  return s.shadow ? 'shadow' : 'on';
}

// ───────────────────────── Query / command ─────────────────────────

const prob = z.number().min(0).max(1);

/** Một dòng `decisions.list` (state gửi đi không có ở đây; chỉ hash). */
export const DecisionListItemSchema = z.strictObject({
  id: IdSchema,
  sessionId: IdSchema.nullable(),
  stepRunId: IdSchema.nullable(),
  point: DecisionPointSchema,
  label: z.string().max(255).nullable(),
  probability: prob.nullable(),
  threshold: prob.nullable(),
  source: DecisionSourceSchema,
  cause: EscalateCauseSchema.nullable(),
  model: z.string().max(200).nullable(),
  error: DecisionRecordErrorSchema.nullable(),
  latencyMs: z.number().int().nonnegative().nullable(),
  truncated: z.boolean(),
  createdAt: TimestampSchema,
});
export type DecisionListItem = z.infer<typeof DecisionListItemSchema>;

export const DecisionsListInputSchema = z.strictObject({
  sessionId: IdSchema.optional(),
  point: DecisionPointSchema.optional(),
  cursor: CursorSchema.optional(),
  limit: limitSchema(500, 50),
});

/** Trạng thái khoá (R2): kiểm bằng `GET /v1/models`, không tốn token. */
export const DECISION_KEY_STATES = ['ok', 'missing', 'invalid', 'unreachable'] as const;

export const DecisionsStatusSchema = z.strictObject({
  provider: z.string().min(1).max(40),
  profile: DecisionProfileSchema,
  /** Bản ghim đang cấu hình. */
  model: z.string().max(200),
  key: z.enum(DECISION_KEY_STATES),
  /** Tổng tháng hiện tại (giờ địa phương). */
  usageMonth: DecisionUsageTotalsSchema,
});
export type DecisionsStatus = z.infer<typeof DecisionsStatusSchema>;

/** `decision.test` (R21, F12 R20): request thật, tốn token — UI hỏi xác nhận trước. */
export const DecisionTestInputSchema = z.strictObject({
  state: z.string().min(1).max(DECISION_STATE_CHARS.max),
  question: DecideQuestionSchema,
  threshold: z.number().min(DECIDE_THRESHOLD_RANGE.min).max(DECIDE_THRESHOLD_RANGE.max).optional(),
  minConfidence: z.number().min(0).max(1).optional(),
  /** `latest` = alias `jev-latest`, chỉ dùng ở playground (R1). */
  model: z.enum(['pinned', 'latest']).default('pinned'),
});

export const DecisionTestOutputSchema = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('answered'),
    model: z.string().max(200),
    probabilities: z.record(z.string().max(255), prob),
    confidence: prob.nullable(),
    score: z.number().nullable(),
    outcome: z.enum(['accept', 'uncertain']),
    /** Nhãn khi `accept`. */
    label: z.string().max(255).nullable(),
    latencyMs: z.number().int().nonnegative(),
    usage: z.strictObject({ inputTokens: z.number().int().nonnegative(), outputTokens: z.number().int().nonnegative() }),
    truncated: z.boolean(),
  }),
  z.strictObject({ status: z.literal('error'), error: DecisionRecordErrorSchema }),
]);
export type DecisionTestOutput = z.infer<typeof DecisionTestOutputSchema>;

export const decisionQueries = {
  'decisions.list': endpoint(DecisionsListInputSchema, pageSchema(DecisionListItemSchema, 500)),
  'decisions.status': endpoint(EmptyInputSchema, DecisionsStatusSchema),
} as const;

export const decisionCommands = {
  'decision.test': endpoint(DecisionTestInputSchema, DecisionTestOutputSchema),
} as const;
