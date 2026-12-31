// Một chỗ sai khuôn mẫu của workflow là sai kiểu gì (F05 R4). Giao diện chọn câu theo đây, không đọc chữ trong `message`: chữ đó đổi theo thư
// viện kiểm schema.
import { z } from 'zod';

export const WORKFLOW_FAULT_LIMITS = { allowed: 50, text: 200 } as const;

export const WorkflowFaultSchema = z.discriminatedUnion('kind', [
  /** Thiếu trường bắt buộc. */
  z.strictObject({ kind: z.literal('missing') }),
  /** Giá trị ngoài danh sách; `allowed` lấy từ schema, không lấy từ file. */
  z.strictObject({ kind: z.literal('not_allowed'), allowed: z.array(z.string().max(WORKFLOW_FAULT_LIMITS.text)).min(1).max(WORKFLOW_FAULT_LIMITS.allowed) }),
  /** Trái một luật có tên, ví dụ `prompt_xor_prompt_file`. */
  z.strictObject({ kind: z.literal('rule'), rule: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/) }),
]);
export type WorkflowFault = z.infer<typeof WorkflowFaultSchema>;

const at = (data: unknown, path: readonly PropertyKey[]): unknown =>
  path.reduce<unknown>((v, k) => (v !== null && typeof v === 'object' && Object.hasOwn(v, k) ? (v as Record<PropertyKey, unknown>)[k] : undefined), data);

/** undefined = sai kiểu khác, chỉ có câu của thư viện. `data`: dữ liệu đã đưa vào schema. */
export function workflowFault(issue: z.core.$ZodIssue, data: unknown): WorkflowFault | undefined {
  // Lỗi của `with` ở bước agent được `WorkflowSchema` báo lại, kèm kiểu đã tính lúc còn lỗi gốc.
  const carried = issue.code === 'custom' ? WorkflowFaultSchema.safeParse(issue.params?.['fault']) : undefined;
  if (carried?.success) return carried.data;
  // Luật của `contracts` đặt tên luật vào `message`.
  if (/^[a-z]+(?:_[a-z]+)*$/.test(issue.message)) return { kind: 'rule', rule: issue.message };
  if (issue.code === 'invalid_value' && issue.values.length > 0) {
    return { kind: 'not_allowed', allowed: issue.values.slice(0, WORKFLOW_FAULT_LIMITS.allowed).map((v) => String(v).slice(0, WORKFLOW_FAULT_LIMITS.text)) };
  }
  return issue.code === 'invalid_type' && at(data, issue.path) === undefined ? { kind: 'missing' } : undefined;
}
