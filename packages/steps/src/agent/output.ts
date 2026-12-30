// `output_schema` của bước `agent` (F06 R7, ADR-003, 02 §5): engine validate lại `structured` bằng zod. Không hợp lệ
// (zod lỗi, lượt không có `structured`, error `schema`) → thử lại ĐÚNG 1 lần kèm ≤ 5 lỗi validate (resume phiên vừa
// xong khi biết, không thì phiên mới với prompt gốc); vẫn lỗi → `failed: output_invalid`. Lỗi đưa vào prompt / message
// có trần độ dài. Vendor từ chối schema (provider trả `internal` khi có `outputSchema`) → `config_error`, không thử lại.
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

/** Trần độ dài mỗi lỗi (nội dung do model quyết định: khoá lạ, giá trị dài); cả khối ≤ 5 × trần. */
export const MAX_ISSUE_CHARS = 300;

/**
 * Lỗi validate đã cắt: tối đa `MAX_OUTPUT_ISSUES` lỗi, mỗi lỗi ≤ `MAX_ISSUE_CHARS` code point. Cắt theo code point, không
 * theo đơn vị UTF-16: tên khoá do model đặt có thể chứa emoji, cắt giữa cặp surrogate làm prompt thử lại có ký tự lẻ.
 */
export function clipIssues(issues: readonly string[]): string[] {
  return issues.slice(0, MAX_OUTPUT_ISSUES).map((i) => {
    const cps = Array.from(i);
    return cps.length > MAX_ISSUE_CHARS ? `${cps.slice(0, MAX_ISSUE_CHARS).join('')}…` : i;
  });
}

/**
 * Lượt thử lại (F06 R7). Biết phiên vừa xong → resume với lời nhắc ngắn kèm lỗi, và `freshPrompt` (prompt gốc kèm lỗi)
 * để kernel dùng khi không resume được. Không biết phiên (error `schema`) → phiên mới với prompt gốc kèm lỗi.
 */
export function retryRequest(base: AgentTurnRequest, issues: readonly string[], sdkSessionId: string | null): AgentTurnRequest {
  // Bước `continue_session`: đề bài đủ (kèm gói bàn giao) nằm ở `freshPrompt`; event bàn giao đã ghi ở lượt đầu.
  const { userText: _shown, notes: _said, handoff: _noted, resumeSessionId: _old, freshPrompt, ...rest } = base;
  const lines = clipIssues(issues).map((i) => `- ${i}`);
  const fresh = [
    freshPrompt ?? base.prompt,
    '',
    '---',
    'Lần chạy trước của bước này trả structured output không khớp `output_schema`. Lỗi:',
    ...lines,
    'Hãy làm bước theo yêu cầu ở trên và trả structured output đúng schema.',
  ].join('\n');
  if (sdkSessionId === null) return { ...rest, prompt: fresh };
  const prompt = [
    'Structured output của lượt trước không khớp `output_schema` của bước. Lỗi:',
    ...lines,
    'Hãy trả lại structured output đúng schema. Không làm lại phần việc đã xong.',
  ].join('\n');
  return { ...rest, prompt, resumeSessionId: sdkSessionId, freshPrompt: fresh };
}
