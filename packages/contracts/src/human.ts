// Contract F09 phía engine: `with` của step `approval` / `input` (spec F09 §4), form `input` + `validateInputValues`
// (hàm thuần), payload theo loại approval (bảng `approvals.payload_json`, plan F09 §3), payload event miền của F09.
// Command / query nằm ở `api/human.ts`. Chỉ type + schema + hàm thuần.
import { z } from 'zod';
import { CommitShaSchema } from './api/trust.ts';
import { PolicyViolationSchema } from './checks.ts';
import { IdSchema, TimestampSchema } from './common.ts';
import { DECIDE_LIMITS, DecisionLabelSchema, DecisionPointSchema } from './decide.ts';
import { StepIdSchema } from './workflow.ts';
import { BaseStatusSchema } from './workspace.ts';

/** Loại việc chờ người (F16 R6) — cũng là `approvals.kind`. */
export const APPROVAL_KINDS = ['plan', 'changes', 'policy_override', 'input', 'decision', 'memory_proposal'] as const;
export const ApprovalKindSchema = z.enum(APPROVAL_KINDS);
export type ApprovalKind = z.infer<typeof ApprovalKindSchema>;

// ───────────────────────── `expires_in` ─────────────────────────

/** `expires_in`: `<số><m|h|d>`, từ 1 phút tới 30 ngày. */
export const EXPIRES_IN_LIMITS = { minMs: 60_000, maxMs: 30 * 24 * 3_600_000 } as const;
const UNIT_MS = { m: 60_000, h: 3_600_000, d: 24 * 3_600_000 } as const;

/** `"24h"` → 86 400 000; sai cú pháp hoặc ngoài giới hạn → null. */
export function parseExpiresIn(text: string): number | null {
  const m = /^([1-9][0-9]{0,4})([mhd])$/.exec(text);
  if (!m) return null;
  const ms = Number(m[1]) * UNIT_MS[m[2] as keyof typeof UNIT_MS];
  return ms >= EXPIRES_IN_LIMITS.minMs && ms <= EXPIRES_IN_LIMITS.maxMs ? ms : null;
}
export const ExpiresInSchema = z.string().refine((s) => parseExpiresIn(s) !== null, { message: 'expires_in' });

// ───────────────────────── Step `approval` ─────────────────────────

/** Khối hiển thị trên thẻ duyệt (spec F09 §4, §5); `memory` chỉ còn để đọc workflow cũ, thẻ không hiện gì (R14). */
export const APPROVAL_SHOW_BLOCKS = ['plan', 'diff', 'checks', 'memory'] as const;
export const ApprovalShowSchema = z.enum(APPROVAL_SHOW_BLOCKS);
export type ApprovalShow = z.infer<typeof ApprovalShowSchema>;

/**
 * `with` của `approval`. `title` được render template; `on_changes` phải là bước đứng trước (validate quy tắc 3,
 * `workflow-validate.ts`); `when` của bước `approval` chỉ tham chiếu `params.*` (R5, quy tắc 4).
 */
export const ApprovalWithSchema = z.strictObject({
  title: z.string().trim().min(1).max(200),
  show: z
    .array(ApprovalShowSchema)
    .max(APPROVAL_SHOW_BLOCKS.length)
    .refine((a) => new Set(a).size === a.length, { message: 'duplicate_show' })
    .default([]),
  on_changes: StepIdSchema.optional(),
  expires_in: ExpiresInSchema.optional(),
});
export type ApprovalWith = z.infer<typeof ApprovalWithSchema>;

// ───────────────────────── Step `input`: form ─────────────────────────

export const INPUT_LIMITS = { maxFields: 20, maxEnumValues: 50, maxString: 4000, maxQuestion: 500 } as const;
/** Tên trường: dùng được trong template `{{steps.<id>.output.<tên>}}`. */
/** Tên trùng thuộc tính sẵn có của object (`__proto__` bị `z.record` bỏ qua, `constructor` đọc ra hàm kế thừa): cấm. */
const RESERVED_FIELD_NAMES: ReadonlySet<string> = new Set(Object.getOwnPropertyNames(Object.prototype));
export const InputFieldNameSchema = z
  .string()
  .regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,39}$/)
  .refine((n) => !RESERVED_FIELD_NAMES.has(n), { message: 'reserved_name' });
const label = z.string().trim().min(1).max(200);
const enumValue = z.string().min(1).max(100);

export const InputFieldSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('enum'),
    values: z
      .array(enumValue)
      .min(1)
      .max(INPUT_LIMITS.maxEnumValues)
      .refine((v) => new Set(v).size === v.length, { message: 'duplicate_value' }),
    label: label.optional(),
  }),
  z.strictObject({ type: z.literal('string'), max_length: z.number().int().min(1).max(INPUT_LIMITS.maxString).optional(), label: label.optional() }),
  z
    .strictObject({ type: z.literal('integer'), min: z.number().int().optional(), max: z.number().int().optional(), label: label.optional() })
    .refine((f) => f.min === undefined || f.max === undefined || f.min <= f.max, { message: 'min_over_max' }),
  z.strictObject({ type: z.literal('boolean'), label: label.optional() }),
]);
export type InputField = z.infer<typeof InputFieldSchema>;

/** `schema` của `input`: 1–20 trường, mọi trường bắt buộc khi submit. */
export const InputSchemaSpecSchema = z
  .record(InputFieldNameSchema, InputFieldSchema)
  .refine((s) => Object.keys(s).length >= 1 && Object.keys(s).length <= INPUT_LIMITS.maxFields, { message: 'fields_count' });
export type InputSchemaSpec = z.infer<typeof InputSchemaSpecSchema>;

export const InputWithSchema = z.strictObject({
  question: z.string().trim().min(1).max(INPUT_LIMITS.maxQuestion),
  schema: InputSchemaSpecSchema,
});
export type InputWith = z.infer<typeof InputWithSchema>;

/** Giá trị form gửi lên (`input.submit` dạng approval). Kiểu từng trường kiểm bằng `validateInputValues`. */
export const InputValueSchema = z.union([z.string().max(INPUT_LIMITS.maxString), z.number(), z.boolean()]);
export const InputValuesSchema = z
  .record(InputFieldNameSchema, InputValueSchema)
  .refine((v) => Object.keys(v).length <= INPUT_LIMITS.maxFields, { message: 'fields_count' });
export type InputValues = Record<string, string | number | boolean>;
/** `input.submit` dạng approval (bước `input` / quyết định lên người, Q-F09-2): giá trị kiểm bằng `validateInputValues` ở engine. */
export const InputSubmitApprovalSchema = z.strictObject({ approvalId: IdSchema, values: InputValuesSchema });

export const INPUT_VALUE_ERRORS = ['missing', 'unknown', 'type', 'not_in_enum', 'too_long', 'empty', 'below_min', 'above_max'] as const;
export type InputValueError = (typeof INPUT_VALUE_ERRORS)[number];
export type InputValuesCheck = { ok: true; values: InputValues } | { ok: false; errors: { field: string; code: InputValueError }[] };

function fieldError(f: InputField, v: string | number | boolean): InputValueError | null {
  switch (f.type) {
    case 'enum':
      return typeof v !== 'string' ? 'type' : f.values.includes(v) ? null : 'not_in_enum';
    case 'string':
      if (typeof v !== 'string') return 'type';
      if (v.trim() === '') return 'empty';
      return v.length > (f.max_length ?? INPUT_LIMITS.maxString) ? 'too_long' : null;
    case 'integer':
      if (typeof v !== 'number' || !Number.isSafeInteger(v)) return 'type';
      if (f.min !== undefined && v < f.min) return 'below_min';
      return f.max !== undefined && v > f.max ? 'above_max' : null;
    case 'boolean':
      return typeof v === 'boolean' ? null : 'type';
  }
}

/** Kiểm giá trị form theo `schema` của bước `input` (R3): đủ mọi trường, không trường lạ, đúng kiểu / miền. Hàm thuần. */
export function validateInputValues(spec: InputSchemaSpec, values: Readonly<Record<string, unknown>>): InputValuesCheck {
  const errors: { field: string; code: InputValueError }[] = [];
  const out: InputValues = {};
  for (const [field, f] of Object.entries(spec)) {
    const v = Object.hasOwn(values, field) ? values[field] : undefined;
    if (v === undefined) {
      errors.push({ field, code: 'missing' });
      continue;
    }
    const code = typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? fieldError(f, v) : 'type';
    if (code) errors.push({ field, code });
    else out[field] = v as string | number | boolean;
  }
  for (const field of Object.keys(values)) if (!Object.hasOwn(spec, field)) errors.push({ field, code: 'unknown' });
  return errors.length ? { ok: false, errors } : { ok: true, values: out };
}

// ───────────────────────── Payload theo loại approval (`approvals.payload_json`) ─────────────────────────

const common = {
  title: z.string().min(1).max(200),
  /** 02 §10.1 không có cột hết hạn → nằm trong payload (plan F09 §3). */
  expiresAt: TimestampSchema.nullable(),
};
const prob = z.number().min(0).max(1);

/** Thẻ duyệt `plan` / `changes` (R2, R10, R13): chỉ hiển thị, không có trường nào đổi được quyết định (INV-15). */
export const ReviewApprovalPayloadSchema = z.strictObject({
  kind: z.enum(['plan', 'changes']),
  ...common,
  show: z.array(ApprovalShowSchema).max(APPROVAL_SHOW_BLOCKS.length),
  onChanges: StepIdSchema.nullable(),
  /** Commit mà thẻ cho xem (diff `base..headSha`); null = chưa có workspace. */
  headSha: CommitShaSchema.nullable(),
  /** R13 / F10 R5b: base đã tiến; null = không có `diff` hoặc base chưa tiến. */
  baseStatus: BaseStatusSchema.nullable(),
  /** R10: điểm `approval.scope_drift` (chỉ hiển thị); null = Jev tắt / không có `diff` / lỗi. */
  scopeDrift: z.strictObject({ decisionId: IdSchema, probability: prob }).nullable(),
  /** R10: không có gợi ý vì đọc thay đổi quá chừng này ms (chỉ hiển thị). Vắng = không có chuyện đó, hoặc thẻ tạo trước T-09-20. */
  scopeDiffLateMs: z.number().int().positive().optional(),
});
export const PolicyOverrideApprovalPayloadSchema = z.strictObject({
  kind: z.literal('policy_override'),
  ...common,
  checkedSha: CommitShaSchema,
  violations: z.array(PolicyViolationSchema).min(1).max(500),
});
export const InputApprovalPayloadSchema = z.strictObject({
  kind: z.literal('input'),
  ...common,
  question: z.string().min(1).max(INPUT_LIMITS.maxQuestion),
  schema: InputSchemaSpecSchema,
});
/** R11: quyết định lên người (`decide` + `on_uncertain: human`); xác suất Jev chỉ làm gợi ý, không chọn sẵn. */
export const DecisionApprovalPayloadSchema = z.strictObject({
  kind: z.literal('decision'),
  ...common,
  decisionId: IdSchema,
  point: DecisionPointSchema,
  /** = `instructions` của câu hỏi `decide` (F14 §4.5), cùng giới hạn. */
  question: z.string().min(1).max(DECIDE_LIMITS.maxInstructions),
  /** Nhãn kết quả có thể có (`choice` + `other`, `noul` = yes/no, `score` = "0"…): tối đa `maxOptions` + 1. */
  options: z
    .array(z.strictObject({ label: DecisionLabelSchema, probability: prob.nullable() }))
    .min(DECIDE_LIMITS.minOptions)
    .max(DECIDE_LIMITS.maxOptions + 1)
    .refine((o) => new Set(o.map((x) => x.label)).size === o.length, { message: 'duplicate_label' }),
});
/**
 * R11: trả lời thẻ `decision` = `input.submit({approvalId, values: { choice: <nhãn> }})`, nhãn phải nằm trong `options`
 * (Owner chốt 2026-12-17). Engine và UI cùng kiểm bằng `validateInputValues(decisionInputSpec(payload), values)`.
 */
export const DECISION_INPUT_FIELD = 'choice';
/** Form một trường enum của thẻ `decision` (không qua `InputSchemaSpecSchema`: `options` được tới `maxOptions` + 1 nhãn). */
export function decisionInputSpec(payload: { readonly options: readonly { readonly label: string }[] }): InputSchemaSpec {
  return { [DECISION_INPUT_FIELD]: { type: 'enum', values: payload.options.map((o) => o.label) } };
}
/** R14 (Phase 3, F15 R37–R38): danh sách đề xuất memory của session. */
export const MemoryProposalApprovalPayloadSchema = z.strictObject({
  kind: z.literal('memory_proposal'),
  ...common,
  proposalIds: z.array(IdSchema).min(1).max(200),
});

export const ApprovalPayloadSchema = z.discriminatedUnion('kind', [
  ReviewApprovalPayloadSchema,
  PolicyOverrideApprovalPayloadSchema,
  InputApprovalPayloadSchema,
  DecisionApprovalPayloadSchema,
  MemoryProposalApprovalPayloadSchema,
]);
export type ApprovalPayload = z.infer<typeof ApprovalPayloadSchema>;

// ───────────────────────── Quyết định ─────────────────────────

/**
 * Trạng thái bản ghi `approvals.state` (02 §10.1): `pending` chờ người; `decided` đã có quyết định (`approval.decide` hoặc
 * `input.submit`); `expired` hết hạn (R6); `cancelled` session bị huỷ khi đang chờ. Chỉ `pending` nhận quyết định (R9).
 */
export const APPROVAL_STATES = ['pending', 'decided', 'expired', 'cancelled'] as const;
export const ApprovalStateSchema = z.enum(APPROVAL_STATES);
export type ApprovalState = z.infer<typeof ApprovalStateSchema>;

export const APPROVAL_DECISIONS = ['approve', 'request_changes', 'reject', 'override'] as const;
export const ApprovalDecisionSchema = z.enum(APPROVAL_DECISIONS);
export type ApprovalDecision = z.infer<typeof ApprovalDecisionSchema>;
/** Lý do tối thiểu khi override policy (F08 R10) và khi bỏ qua finding (R12). */
export const MIN_REASON_CHARS = 10;
export const COMMENT_MAX_CHARS = 8000;
// `HumanOutcome` (plan F09 §2) khai ở `step.ts` cùng `HumanGateway` (T-06-16); giá trị `submit` đã qua `validateInputValues`.

// ───────────────────────── Payload event miền (F13 R1) ─────────────────────────

export const ApprovalRequestedPayloadSchema = z.strictObject({
  approvalId: IdSchema,
  kind: ApprovalKindSchema,
  stepId: StepIdSchema,
  title: z.string().min(1).max(200),
  expiresAt: TimestampSchema.nullable(),
  /** R1: có gửi thông báo OS (mặc định bật cho approval / input của workflow, tắt cho chat). */
  notify: z.boolean(),
});
/** R8: `{kind, decision, comment, actor: 'user'}`; `submit` = trả lời `input` / `decision`. */
export const ApprovalDecidedPayloadSchema = z.strictObject({
  approvalId: IdSchema,
  kind: ApprovalKindSchema,
  decision: z.enum([...APPROVAL_DECISIONS, 'submit']),
  comment: z.string().max(COMMENT_MAX_CHARS).nullable(),
  actor: z.literal('user'),
});
/** F08 R10: override bắt buộc lý do ≥ 10 ký tự, `actor=user`. */
export const PolicyOverridePayloadSchema = z.strictObject({
  approvalId: IdSchema,
  checkedSha: CommitShaSchema,
  reason: z.string().min(MIN_REASON_CHARS).max(COMMENT_MAX_CHARS),
  violations: z.number().int().positive(),
});
export const FindingDismissedPayloadSchema = z.strictObject({
  findingId: IdSchema,
  reason: z.string().min(MIN_REASON_CHARS).max(COMMENT_MAX_CHARS),
});
export const FindingReopenedPayloadSchema = z.strictObject({ findingId: IdSchema });
export type ApprovalRequestedPayload = z.infer<typeof ApprovalRequestedPayloadSchema>;
export type ApprovalDecidedPayload = z.infer<typeof ApprovalDecidedPayloadSchema>;
export type PolicyOverridePayload = z.infer<typeof PolicyOverridePayloadSchema>;
export type FindingDismissedPayload = z.infer<typeof FindingDismissedPayloadSchema>;
export type FindingReopenedPayload = z.infer<typeof FindingReopenedPayloadSchema>;
