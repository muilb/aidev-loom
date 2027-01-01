// API và cài đặt F14 (spec §6, 02 §11, §12; F12 R18–R21): `decisions.list`, `decisions.get`, `decisions.status`, `decision.test`;
// nhóm `decisions` cấp app (profile, model ghim, timeout, `maxStateChars`) và cấp project (`on|off`, `shadow`).
import { z } from 'zod';
import { CursorSchema, IdSchema, TimestampSchema, limitSchema, pageSchema } from '../common.ts';
import {
  BUILTIN_DECISION_POINTS,
  DECIDE_THRESHOLD_RANGE,
  DecideQuestionSchema,
  DecisionPointSchema,
  DecisionRecordErrorSchema,
  DecisionSourceSchema,
  DecisionUsageTotalsSchema,
  EscalateCauseSchema,
  ProviderQuestionSchema,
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

/** Trần số lần hỏi Jev mỗi session (F12 R18): mặc định 50. Khoảng 1–1000 là giới hạn của contract, spec chưa nêu. */
export const DECISION_CALLS_PER_SESSION = { min: 1, max: 1000, default: 50 } as const;
/** Tên biến môi trường chứa khoá Jev (F12 R18, F14 R2): mặc định `TYPESAFE_API_KEY`. */
export const DEFAULT_DECISION_KEY_ENV = 'TYPESAFE_API_KEY';
export const DecisionKeyEnvSchema = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/, 'env var name');

/**
 * Nhóm `decisions` của cài đặt app (02 §12, F12 R18). Không chứa khoá: khoá chỉ đọc từ biến môi trường tên `keyEnv`
 * (R2). `callsPerSession` = trần số lần hỏi mỗi session.
 */
const decisionsAppSettingsShape = {
  profile: DecisionProfileSchema,
  keyEnv: DecisionKeyEnvSchema,
  model: z.string().min(1).max(200),
  timeoutMs: z.number().int().min(DECISION_TIMEOUT_MS.min).max(DECISION_TIMEOUT_MS.max),
  maxStateChars: z.number().int().min(DECISION_STATE_CHARS.min).max(DECISION_STATE_CHARS.max),
  callsPerSession: z.number().int().min(DECISION_CALLS_PER_SESSION.min).max(DECISION_CALLS_PER_SESSION.max),
};
export const DecisionsAppSettingsSchema = z
  .strictObject(decisionsAppSettingsShape)
  .refine((s) => PINNED_MODEL_PATTERNS[s.profile].test(s.model), { message: 'model_not_pinned', path: ['model'] });
export type DecisionsAppSettings = z.infer<typeof DecisionsAppSettingsSchema>;
/** `settings.update` nhóm `decisions`: từng khoá tuỳ chọn; engine kiểm lại cả nhóm sau khi gộp (model phải ghim). */
export const DecisionsAppSettingsPatchSchema = z.strictObject(decisionsAppSettingsShape).partial();

export const DEFAULT_DECISIONS_APP_SETTINGS: DecisionsAppSettings = {
  profile: 'typesafe',
  keyEnv: DEFAULT_DECISION_KEY_ENV,
  model: 'jev-1.14.0',
  timeoutMs: DECISION_TIMEOUT_MS.default,
  maxStateChars: DECISION_STATE_CHARS.default,
  callsPerSession: DECISION_CALLS_PER_SESSION.default,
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

/**
 * Một dòng `decisions.list` (F14 §6, F03 R11). Không có nội dung state đã gửi: đọc bằng `decisions.get`. Bốn trường cuối
 * thêm cho thẻ quyết định (T-03-17), tuỳ chọn để client / engine cũ không vỡ:
 * - `question`: câu hỏi đã gửi provider (cột `question_json`: đã xáo phương án, có `other`); null khi cột không đọc được;
 * - `probabilities`: xác suất từng phương án theo `answer_json` (`noul` → `yes` = p, `no` = 1 − p); null khi không có câu trả lời
 *   của provider (người chọn, mặc định khi tắt Jev, lỗi);
 * - `confidence`: cột `confidence` (`choice`, `score`);
 * - `hasState`: có file state đã gửi (`state_path` không null).
 */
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
  question: ProviderQuestionSchema.nullable().optional(),
  probabilities: z.record(z.string().max(255), prob).nullable().optional(),
  confidence: prob.nullable().optional(),
  hasState: z.boolean().optional(),
});
export type DecisionListItem = z.infer<typeof DecisionListItemSchema>;

export const DecisionGetInputSchema = z.strictObject({ id: IdSchema });

/**
 * Vì sao `decisions.get` không có state: `not_sent` = không gửi state (người chọn, mặc định, memo, tắt Jev, hết ngân sách);
 * `missing` = file không còn; `unreadable` = đọc lỗi, hỏng, hoặc không đúng chỗ engine ghi; `too_large` = vượt `DECISION_STATE_CHARS.max`;
 * `not_kept` = đã gửi nhưng app không lưu nội dung (gợi ý workflow, F14 R12).
 */
export const DECISION_STATE_UNAVAILABLE = ['not_sent', 'missing', 'unreadable', 'too_large', 'not_kept'] as const;

/**
 * `decisions.get` (F03 R11 "Xem state đã gửi"): một bản ghi cùng dạng dòng `decisions.list`, kèm `state` = nguyên văn state đã
 * gửi provider (đã che secret và cắt trước khi gửi, F14 R10; engine không che lại, không sửa). Không đọc được → `state: null`
 * và `stateUnavailable` nói lý do, không phải lỗi. Không có bản ghi → lỗi `not_found`.
 */
export const DecisionGetOutputSchema = DecisionListItemSchema.extend({
  state: z.string().max(DECISION_STATE_CHARS.max).nullable(),
  stateUnavailable: z.enum(DECISION_STATE_UNAVAILABLE).nullable(),
}).refine((d) => (d.state === null) !== (d.stateUnavailable === null), { message: 'state_xor_unavailable', path: ['stateUnavailable'] });
export type DecisionGetOutput = z.infer<typeof DecisionGetOutputSchema>;

export const DecisionsListInputSchema = z.strictObject({
  sessionId: IdSchema.optional(),
  point: DecisionPointSchema.optional(),
  cursor: CursorSchema.optional(),
  limit: limitSchema(500, 50),
});

/** Trạng thái khoá (R2): kiểm bằng `GET /v1/models`, không tốn token. */
export const DECISION_KEY_STATES = ['ok', 'missing', 'invalid', 'unreachable'] as const;

/** Chế độ của điểm built-in (F14 R22): hằng số trong code, đổi bằng ADR. */
export const DECISION_POINT_MODES = ['active', 'shadow'] as const;
/** Số ngày của tỉ lệ tự quyết / lên người ở `decisions.status.points` (F12 R21). */
export const DECISION_POINT_STATS_DAYS = 30;

const count = z.number().int().nonnegative();

/**
 * Một điểm built-in ở `decisions.status.points` (F12 R21, Q4 của plan F12): ngưỡng và chế độ hiện hành (chỉ xem), số lần
 * tự quyết / lên người trong `DECISION_POINT_STATS_DAYS` ngày (UI tính tỉ lệ). `threshold: null` = chưa đặt (`memory.*`).
 */
export const DecisionPointStatusSchema = z.strictObject({
  point: z.enum(BUILTIN_DECISION_POINTS),
  threshold: prob.nullable(),
  mode: z.enum(DECISION_POINT_MODES),
  auto30d: count,
  escalated30d: count,
});
export type DecisionPointStatus = z.infer<typeof DecisionPointStatusSchema>;

export const DecisionsStatusSchema = z.strictObject({
  provider: z.string().min(1).max(40),
  profile: DecisionProfileSchema,
  /** Tên biến môi trường đang đọc khoá (F12 R18); không bao giờ có giá trị khoá. */
  keyEnv: DecisionKeyEnvSchema,
  /** Bản ghim đang cấu hình. */
  model: z.string().max(200),
  key: z.enum(DECISION_KEY_STATES),
  /** Tổng ngày hôm nay (giờ địa phương), F12 R18. */
  usageDay: DecisionUsageTotalsSchema,
  /** Tổng tháng hiện tại (giờ địa phương). */
  usageMonth: DecisionUsageTotalsSchema,
  /** Đủ mọi điểm built-in, theo thứ tự `BUILTIN_DECISION_POINTS`. */
  points: z.array(DecisionPointStatusSchema).max(BUILTIN_DECISION_POINTS.length),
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
  'decisions.get': endpoint(DecisionGetInputSchema, DecisionGetOutputSchema),
  'decisions.status': endpoint(EmptyInputSchema, DecisionsStatusSchema),
} as const;

export const decisionCommands = {
  'decision.test': endpoint(DecisionTestInputSchema, DecisionTestOutputSchema),
} as const;
