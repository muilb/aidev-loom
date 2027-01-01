// Contract F14 phía engine: step `decide` (R16, R17), cổng `DecisionGateway` cho `StepContext.decide` (02 §4, §5b),
// bản ghi `decisions` (02 §10.1, INV-16), payload event (F13 R1), ngân sách / usage quyết định (02 §14.2, R19).
// Chỉ type + schema + hàm thuần; điều phối ở `service-decisions`, ghi trong transaction ở lõi (ADR-014 §2).
import { z } from 'zod';
import { IdSchema, TimestampSchema, type AbortSignalLike } from './common.ts';
import { type Answer, DECISION_ERROR_CODES, type DecisionRule, OTHER_LABEL, type Question } from './decision.ts';

/** Nhãn phương án (F14 R17). */
export const DecisionLabelSchema = z.string().regex(/^[a-z0-9_-]{1,40}$/);
/** Ngưỡng tác giả workflow đặt được (F14 R5): [0.6, 0.99]. */
export const DECIDE_THRESHOLD_RANGE = { min: 0.6, max: 0.99 } as const;
/** Số phương án của `choice` (không tính `other`) và số mức của `score` (F14 R17, §4.5). */
export const DECIDE_LIMITS = { minOptions: 2, maxOptions: 50, minLevels: 2, maxLevels: 10, maxInstructions: 2000, maxStateTemplate: 64 * 1024 } as const;

/** Nguồn của một quyết định (F14 R7). */
export const DECISION_SOURCES = ['jev', 'human', 'default', 'memo'] as const;
export const DecisionSourceSchema = z.enum(DECISION_SOURCES);
export type DecisionSource = z.infer<typeof DecisionSourceSchema>;

/** Lý do một quyết định đi theo `on_uncertain` (F13 R1 `decision_escalated.cause`). */
export const ESCALATE_CAUSES = ['uncertain', 'error', 'timeout', 'disabled', 'budget', 'shadow'] as const;
export const EscalateCauseSchema = z.enum(ESCALATE_CAUSES);
export type EscalateCause = z.infer<typeof EscalateCauseSchema>;

const instructions = z.string().min(1).max(DECIDE_LIMITS.maxInstructions);
const description = z.string().min(1).max(DECIDE_LIMITS.maxInstructions);

/** Câu hỏi trong `with.question` của step `decide` (F14 §4.5). */
export const DecideQuestionSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('choice'),
    instructions,
    options: z
      .record(DecisionLabelSchema, description.nullable())
      .refine((o) => Object.keys(o).length >= DECIDE_LIMITS.minOptions && Object.keys(o).length <= DECIDE_LIMITS.maxOptions, { message: 'options_count' })
      .refine((o) => !Object.hasOwn(o, OTHER_LABEL), { message: 'option_is_other' }),
    /** `false` = tắt phương án `other` (F14 R6). */
    other: z.boolean().optional(),
  }),
  z.strictObject({ type: z.literal('noul'), instructions, criteria: z.strictObject({ true: description, false: description }).optional() }),
  z.strictObject({ type: z.literal('score'), instructions, levels: z.array(description).min(DECIDE_LIMITS.minLevels).max(DECIDE_LIMITS.maxLevels) }),
]);
export type DecideQuestion = z.infer<typeof DecideQuestionSchema>;

/** `on_uncertain` (F14 R7). */
export const OnUncertainSchema = z.union([z.enum(['human', 'fail']), z.strictObject({ default: DecisionLabelSchema })]);
export type OnUncertain = z.infer<typeof OnUncertainSchema>;

/**
 * Nhãn kết quả có thể có của một câu hỏi: `choice` = phương án (+ `other` trừ khi `other: false`); `noul` = `yes` / `no`;
 * `score` = chỉ số mức dạng chuỗi (`"0"`…), như `resolveDecision` trả.
 */
export function decideLabels(q: DecideQuestion): string[] {
  if (q.type === 'choice') return [...Object.keys(q.options), ...(q.other === false ? [] : [OTHER_LABEL])];
  if (q.type === 'noul') return ['yes', 'no'];
  return q.levels.map((_, i) => String(i));
}

const decideWith = (state: z.ZodString) => z
  .strictObject({
    state,
    question: DecideQuestionSchema,
    threshold: z.number().min(DECIDE_THRESHOLD_RANGE.min).max(DECIDE_THRESHOLD_RANGE.max).optional(),
    min_confidence: z.number().min(0).max(1).optional(),
    on_uncertain: OnUncertainSchema,
  })
  .refine((w) => typeof w.on_uncertain === 'string' || decideLabels(w.question).includes(w.on_uncertain.default), {
    message: 'default_not_a_label',
    path: ['on_uncertain', 'default'],
  })
  .refine((w) => w.question.type !== 'score' || w.threshold === undefined, { message: 'threshold_not_for_score', path: ['threshold'] })
  .refine((w) => w.question.type === 'score' || w.min_confidence === undefined, { message: 'min_confidence_only_for_score', path: ['min_confidence'] });

/** `with` của step `decide` trong file workflow (F14 §4.5, R16, R17). `state` là template, engine render trước khi gửi. */
export const DecideWithSchema = decideWith(z.string().min(1).max(DECIDE_LIMITS.maxStateTemplate));
/** `with` sau khi render: `state` không giới hạn độ dài, `service-decisions` cắt trước khi gửi (R10, T-14-18). */
export const RenderedDecideWithSchema = decideWith(z.string().min(1));
export type DecideWith = z.infer<typeof DecideWithSchema>;

/** Quy tắc `resolveDecision` của một `with` đã validate (mặc định 02 §5b). */
export function decideRule(w: DecideWith): DecisionRule {
  if (w.question.type === 'score') return w.min_confidence === undefined ? {} : { minConfidence: w.min_confidence };
  const rule: DecisionRule = w.threshold === undefined ? {} : { threshold: w.threshold };
  return w.question.type === 'choice' ? { ...rule, labels: decideLabels(w.question) } : rule;
}

const prob = z.number().min(0).max(1);

/** Output của step `decide` (F14 R16), đọc bằng `when: steps.<id>.output.label == …` (02 §3.6). */
export const DecideOutputSchema = z.strictObject({
  label: DecisionLabelSchema,
  /** Xác suất của nhãn được chọn; null khi người chọn / mặc định mà không có câu trả lời Jev. */
  probability: prob.nullable(),
  probabilities: z.record(z.string().max(40), prob),
  confidence: prob.optional(),
  score: z.number().optional(),
  source: DecisionSourceSchema,
  decisionId: IdSchema,
});
export type DecideOutput = z.infer<typeof DecideOutputSchema>;

// ───────────────────────── Cảnh báo validate §3.8: `when` tham chiếu nhãn không có (F14 R17) ─────────────────────────

/** Bước tối thiểu để kiểm: không phụ thuộc DSL đầy đủ (T-06-10 gọi hàm này trong khung validate §3.8). */
export interface DecideCheckStep {
  id: string;
  uses: string;
  with?: unknown;
  when?: string | undefined;
}
export interface DecideLabelWarning {
  /** Bước có `when` sai. */
  stepId: string;
  /** Bước `decide` được tham chiếu. */
  decideStepId: string;
  label: string;
  code: 'unknown_decide_label';
}

const WHEN_LABEL = /^\s*steps\.([a-z][a-z0-9-]{0,39})\.output\.label\s*(?:==|!=)\s*(?:'([^']*)'|"([^"]*)"|(\S+))\s*$/;

/**
 * F14 R17: `when` so `steps.<id>.output.label` với nhãn không thuộc tập nhãn của bước `decide` đó → cảnh báo (không phải
 * lỗi: có thể là sai chính tả). Bước `decide` có `with` không hợp lệ thì bỏ qua (lỗi đã báo ở quy tắc 2).
 */
export function decideLabelWarnings(steps: readonly DecideCheckStep[]): DecideLabelWarning[] {
  const labels = new Map<string, string[]>();
  for (const s of steps) {
    if (s.uses !== 'decide') continue;
    const w = DecideWithSchema.safeParse(s.with);
    if (w.success) labels.set(s.id, decideLabels(w.data.question));
  }
  const out: DecideLabelWarning[] = [];
  for (const s of steps) {
    const m = s.when === undefined ? null : WHEN_LABEL.exec(s.when);
    if (!m) continue;
    const decideStepId = m[1] as string;
    const label = m[2] ?? m[3] ?? m[4] ?? '';
    const known = labels.get(decideStepId);
    if (known && !known.includes(label)) out.push({ stepId: s.id, decideStepId, label, code: 'unknown_decide_label' });
  }
  return out;
}

// ───────────────────────── Cổng `DecisionGateway` (02 §4 `StepContext.decide`, §5b) ─────────────────────────

/** Điểm quyết định built-in (F14 §4.4, danh sách đóng, thêm qua ADR). */
export const BUILTIN_DECISION_POINTS = [
  'approval.scope_drift',
  'review.finding_resolved',
  'review.same_finding',
  'workflow.route',
  'memory.relevant',
  'memory.worth_keeping',
  'memory.same',
  'memory.conflicts',
  'memory.still_valid',
] as const;
export type BuiltinDecisionPoint = (typeof BUILTIN_DECISION_POINTS)[number];
/** `step:<stepId>` (step `decide`) hoặc id điểm built-in. */
export const DecisionPointSchema = z.union([z.enum(BUILTIN_DECISION_POINTS), z.string().regex(/^step:[a-z][a-z0-9-]{0,39}$/)]);
export type DecisionPoint = z.infer<typeof DecisionPointSchema>;

/** Một phần dữ liệu engine đã có (R10): `service-decisions` ghép, che secret, cắt rồi mới gửi. */
export interface DecisionStatePart {
  /** Tiêu đề phần, ví dụ `Task`, `Diff`. */
  title: string;
  text: string;
  /** Dữ liệu không tin cậy (diff, output agent): đặt trong khung dữ liệu (E9). */
  untrusted?: boolean;
}

/** Một câu hỏi gửi qua cổng, dùng chung cho step `decide` và điểm built-in. */
export interface DecisionAsk {
  point: DecisionPoint;
  state: readonly DecisionStatePart[];
  question: Question;
  rule: DecisionRule;
  /** `safe` = hướng an toàn của điểm built-in (R15). */
  onUncertain: OnUncertain | 'safe';
  /** Ví dụ `{ type: 'approval', id }`. */
  subject?: { type: string; id: string };
  /** Câu hỏi so hai đối tượng cùng vai trò → thứ tự chuẩn, không xáo (E7). */
  pair?: readonly [string, string];
}

export type DecisionOutcome =
  | { kind: 'decided'; label: string; source: 'jev' | 'default' | 'memo'; decisionId: string; answer?: Answer; cause?: EscalateCause }
  | { kind: 'escalate_human'; cause: EscalateCause; hints?: Record<string, number>; pendingId: string }
  | { kind: 'failed'; reason: 'decision_uncertain'; cause: EscalateCause; decisionId: string };

/**
 * Cổng quyết định trong `StepContext.decide` (02 §4). Lõi giữ khe; bản cài là điều phối của `service-decisions`,
 * `engine-host` nối; chưa nối → luôn `escalate_human` với cause `disabled`. Không có đường tới
 * `approval.decide`, policy, budget hay `readScope` (INV-15).
 */
export interface DecisionGateway {
  ask(req: DecisionAsk, signal?: AbortSignalLike): Promise<DecisionOutcome>;
  /** Người chọn ở thẻ "Cần bạn" → bản ghi `source: human`, cùng transaction với kết quả input (INV-16). Trả id bản ghi. */
  recordHuman(pendingId: string, label: string): string;
}

// ───────────────────────── Bản ghi `decisions` (02 §10.1, INV-16) ─────────────────────────

const AnswerSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('noul'), p: prob }),
  z.strictObject({ type: z.literal('choice'), choice: z.string().max(255), probabilities: z.record(z.string().max(255), prob), confidence: prob }),
  z.strictObject({ type: z.literal('score'), score: z.number(), probabilities: z.record(z.string().max(4), prob), confidence: prob }),
]);

/**
 * Câu hỏi đúng dạng gửi tới provider (`Question` của 02 §5b): `choice` 1–255 phương án (đã thêm `other`, R6; nhãn
 * built-in như `update:<id>` của `memory.same`), `score` 2–10 mức. Khác `DecideQuestionSchema` (dạng tác giả workflow viết).
 */
export const ProviderQuestionSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('noul'),
    instructions,
    criteria: z.strictObject({ true: z.string().max(2000), false: z.string().max(2000) }).optional(),
  }),
  z.strictObject({
    type: z.literal('choice'),
    instructions,
    criteria: z
      .record(z.string().min(1).max(255), z.string().max(2000).nullable())
      .refine((c) => Object.keys(c).length >= 1 && Object.keys(c).length <= 255, { message: 'choice_criteria_count' }),
  }),
  z.strictObject({ type: z.literal('score'), instructions, criteria: z.array(z.string().min(1).max(2000)).min(2).max(10) }),
]);
const _providerQuestionMatches: z.ZodType<Question> = ProviderQuestionSchema;
void _providerQuestionMatches;

/** Lỗi provider trong bản ghi: không bao giờ có body (R8, ADR-010). */
export const DecisionRecordErrorSchema = z.strictObject({
  /** Mã của provider, hoặc `cancelled`: app huỷ một lần hỏi đã gửi mà không thuộc bước nào (F14 R12). */
  code: z.enum([...DECISION_ERROR_CODES, 'cancelled']),
  status: z.number().int().min(100).max(599).nullable(),
  requestId: z.string().max(200).nullable(),
  /** ≤ 200 ký tự đầu, đã che secret. */
  message: z.string().max(200),
});

const tokens = z.number().int().nonnegative();
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);

/** Bản ghi `service-decisions` dựng; lõi chỉ ghi qua `DecisionLedger.stage` (một dòng + một event). */
export const DecisionRecordSchema = z.strictObject({
  id: IdSchema,
  sessionId: IdSchema.nullable(),
  stepRunId: IdSchema.nullable(),
  point: DecisionPointSchema,
  questionKey: z.string().min(1).max(100),
  questionHash: sha256,
  /** Câu hỏi đã gửi tới provider (sau khi xáo phương án theo `optionSeed`, có `other`), cột `question_json` (02 §10.1). */
  question: ProviderQuestionSchema,
  stateHash: sha256,
  /** `sessions/<id>/decisions/<decisionId>.json`; null khi không gửi state (tắt Jev, ngân sách, `human`, `default`). */
  statePath: z.string().max(260).nullable(),
  truncated: z.boolean(),
  provider: z.string().max(40).nullable(),
  profile: z.string().max(40).nullable(),
  /** `response.model` (bản thực tế, R3); null khi không gọi provider. */
  model: z.string().max(200).nullable(),
  optionSeed: z.number().int().nullable(),
  answer: AnswerSchema.nullable(),
  /** Nhãn đã chọn: nhãn step `decide` hay nhãn built-in (`update:<id>`, F14 §4.4). */
  label: z.string().max(255).nullable(),
  probability: prob.nullable(),
  confidence: prob.nullable(),
  threshold: prob.nullable(),
  source: DecisionSourceSchema,
  /** Có khi quyết định đi theo `on_uncertain`. */
  cause: EscalateCauseSchema.nullable(),
  error: DecisionRecordErrorSchema.nullable(),
  latencyMs: z.number().int().nonnegative().nullable(),
  usage: z.strictObject({ inputTokens: tokens, outputTokens: tokens }).nullable(),
  subject: z.strictObject({ type: z.string().min(1).max(40), id: z.string().min(1).max(100) }).nullable(),
  createdAt: TimestampSchema,
});
export type DecisionRecord = z.infer<typeof DecisionRecordSchema>;

/** Payload event `decision_made` (F13 R1). */
export const DecisionMadePayloadSchema = z.strictObject({
  decisionId: IdSchema,
  point: DecisionPointSchema,
  label: z.string().max(255),
  probability: prob.nullable(),
  threshold: prob.nullable(),
  source: DecisionSourceSchema,
  model: z.string().max(200).nullable(),
});
export type DecisionMadePayload = z.infer<typeof DecisionMadePayloadSchema>;
/** Payload event `decision_escalated` (F13 R1). */
export const DecisionEscalatedPayloadSchema = z.strictObject({ decisionId: IdSchema, point: DecisionPointSchema, cause: EscalateCauseSchema });
export type DecisionEscalatedPayload = z.infer<typeof DecisionEscalatedPayloadSchema>;

// ───────────────────────── Ngân sách và usage (02 §14.2, R19) ─────────────────────────

/** Mặc định mỗi session: 50 lần gọi, 10 cho nhóm `memory.*` (tính cả vào 50). */
export const DEFAULT_DECISION_BUDGET = { calls: 50, memoryCalls: 10 } as const;
export const DecisionBudgetSchema = z
  .strictObject({ calls: tokens, memoryCalls: tokens })
  .refine((b) => b.memoryCalls <= b.calls, { message: 'memory_calls_over_calls', path: ['memoryCalls'] });
export type DecisionBudget = z.infer<typeof DecisionBudgetSchema>;
/** `usage.decision`: token Jev tính riêng, không cộng vào token agent. */
export const DecisionUsageTotalsSchema = z.strictObject({ calls: tokens, inputTokens: tokens, outputTokens: tokens });
export type DecisionUsageTotals = z.infer<typeof DecisionUsageTotalsSchema>;
