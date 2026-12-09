// Spike S3 — quy tắc parse / thử lại đề xuất cho F07 (R2–R4), viết thành hàm thuần để test offline.
// Không phải code feature: chỉ để chốt hành vi và làm bằng chứng cho ADR-003.
import type { JsonSchema } from './schemas.ts';
import { validateStructured } from './validate.ts';

/** Kết quả một lượt reviewer, đã qua adapter provider (02 §5). */
export type ReviewAttempt =
  | { kind: 'done'; structured?: unknown }
  | { kind: 'error'; code: 'schema' | 'schema_rejected' | 'transient' | 'other'; message: string };

export type ReviewDecision =
  | { action: 'accept'; value: { verdict: 'pass' | 'fail'; findings: unknown[] }; addedNoReasonFinding: boolean }
  | { action: 'retry'; feedback: string }
  | { action: 'fail'; reason: 'review_invalid' | 'config_error' }
  | { action: 'delegate' };

/** Số lần engine thử lại khi output không hợp lệ (F07 R3 giữ 1); thử lại nội bộ của SDK nằm ngoài con số này. */
export const ENGINE_RETRIES = 1;

function feedbackOf(issues: string[]): string {
  return [
    'Your previous structured output was rejected by the engine:',
    ...issues.map((i) => `- ${i}`),
    'Return the complete review again through the structured output channel. Do not answer in plain text.',
  ].join('\n');
}

export function decide(attempt: ReviewAttempt, attemptNo: number, schema: JsonSchema): ReviewDecision {
  if (attempt.kind === 'error') {
    // Codex 400 invalid_json_schema: lỗi cấu hình, tất định — thử lại vô ích.
    if (attempt.code === 'schema_rejected') return { action: 'fail', reason: 'config_error' };
    // Lỗi khác (transient, auth…) đi theo 02 §5, không tính vào lượt thử lại của F07.
    if (attempt.code !== 'schema') return { action: 'delegate' };
    return attemptNo <= ENGINE_RETRIES ? { action: 'retry', feedback: feedbackOf([attempt.message]) } : { action: 'fail', reason: 'review_invalid' };
  }
  // `done` không có structured (Claude: result success nhưng model bỏ cuộc bằng text) = KHÔNG hợp lệ, không phải pass.
  const v = validateStructured(schema, attempt.structured);
  if (!v.ok) return attemptNo <= ENGINE_RETRIES ? { action: 'retry', feedback: feedbackOf(v.issues) } : { action: 'fail', reason: 'review_invalid' };
  const value = attempt.structured as { verdict: 'pass' | 'fail'; findings: unknown[] };
  // R4: fail không nêu finding → thêm finding major (đã gặp 1/20 lần với haiku, v2).
  if (value.verdict === 'fail' && value.findings.length === 0) {
    const added = { file: '', line: 0, severity: 'major', message: 'reviewer fail không nêu lý do', fingerprint: null };
    return { action: 'accept', value: { verdict: 'fail', findings: [added] }, addedNoReasonFinding: true };
  }
  return { action: 'accept', value, addedNoReasonFinding: false };
}

/** Kiểm schema trước khi chạy (lúc validate workflow, 02 §3.8): tập con "strict" dùng được cho cả Claude và Codex. */
export function portableSchemaIssues(schema: JsonSchema, at = '(gốc)'): string[] {
  const issues: string[] = [];
  const type = schema['type'];
  const isObject = type === 'object' || (Array.isArray(type) && type.includes('object'));
  if (isObject) {
    const props = (schema['properties'] ?? {}) as Record<string, JsonSchema>;
    const required = new Set((schema['required'] ?? []) as string[]);
    if (schema['additionalProperties'] !== false) issues.push(`${at}: thiếu additionalProperties: false`);
    for (const k of Object.keys(props)) if (!required.has(k)) issues.push(`${at}.${k}: phải nằm trong required (tuỳ chọn → kiểu nullable)`);
    for (const [k, sub] of Object.entries(props)) issues.push(...portableSchemaIssues(sub, `${at}.${k}`));
  }
  const items = schema['items'];
  if (items && typeof items === 'object') issues.push(...portableSchemaIssues(items as JsonSchema, `${at}[]`));
  for (const key of ['anyOf', 'oneOf'] as const) {
    const alts = schema[key];
    if (Array.isArray(alts)) alts.forEach((a, i) => issues.push(...portableSchemaIssues(a as JsonSchema, `${at}.${key}[${i}]`)));
  }
  const min = schema['minItems'];
  const max = schema['maxItems'];
  if (typeof min === 'number' && typeof max === 'number' && min > max) issues.push(`${at}: minItems > maxItems (không thể thoả)`);
  return issues;
}
