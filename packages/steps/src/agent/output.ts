// `output_schema` của bước `agent` (F06 R7, ADR-003, 02 §5): engine validate lại `structured` bằng zod. Không hợp lệ
// (zod lỗi, lượt không có `structured`, error `schema`) → thử lại ĐÚNG 1 lần bằng resume kèm ≤ 5 lỗi validate; vẫn lỗi
// → `failed: output_invalid`. Vendor từ chối schema (provider trả `internal` khi có `outputSchema`) → `config_error`,
// không thử lại.
import { strictJsonSchemaToZod, type JSONSchema } from '@aidev/contracts';
import type { AgentTurnRequest, AgentTurnResult } from '@aidev/kernel';

type Validator = ReturnType<typeof strictJsonSchemaToZod>;

/** Số lỗi validate tối đa đưa vào lượt thử lại (F06 R7). */
export const MAX_OUTPUT_ISSUES = 5;

export type OutputCheck = { ok: true; structured: unknown } | { ok: false; issues: string[] };

/** Dựng zod từ `output_schema`; schema ngoài tập con strict (workflow lẽ ra đã bị chặn khi validate) → `null`. */
export function outputValidator(schema: JSONSchema): Validator | null {
  try {
    return strictJsonSchemaToZod(schema);
  } catch {
    return null;
  }
}

/** Kiểm `structured` của lượt thành công; lỗi dạng `<đường dẫn>: <thông điệp>`, tối đa `MAX_OUTPUT_ISSUES`. */
export function checkOutput(validator: Validator, res: Extract<AgentTurnResult, { ok: true }>): OutputCheck {
  if (res.structured === undefined) return { ok: false, issues: ['(gốc): lượt kết thúc mà không có structured output'] };
  const parsed = validator.safeParse(res.structured);
  if (parsed.success) return { ok: true, structured: parsed.data };
  const issues = parsed.error.issues.slice(0, MAX_OUTPUT_ISSUES).map((i) => `${i.path.length ? i.path.join('.') : '(gốc)'}: ${i.message}`);
  return { ok: false, issues };
}

/** Lượt thử lại: resume phiên vừa xong (nếu có) với lời nhắc kèm lỗi validate. */
export function retryRequest(base: AgentTurnRequest, issues: readonly string[], sdkSessionId: string | null): AgentTurnRequest {
  const { userText: _shown, ...rest } = base;
  const prompt = [
    'Structured output của lượt trước không khớp `output_schema` của bước. Lỗi:',
    ...issues.slice(0, MAX_OUTPUT_ISSUES).map((i) => `- ${i}`),
    'Hãy trả lại structured output đúng schema. Không làm lại phần việc đã xong.',
  ].join('\n');
  return { ...rest, prompt, ...(sdkSessionId !== null ? { resumeSessionId: sdkSessionId } : {}) };
}
