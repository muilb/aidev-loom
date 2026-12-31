// Danh sách workflow nên có mà AI trả về sau khi đọc một kit lệnh, skill, tài liệu (F05 R14, AC-05-30; T-05-51). Là chữ trong câu trả lời, chưa
// phải bản nháp: người dùng chọn từng mục rồi app mới nhờ soạn, mỗi lượt một bản.
import { z } from 'zod';
import { redactSecrets } from './redact.ts';
import { WorkflowIdSchema } from './workflow.ts';

/** Tên của khối; bên trong là JSON theo `WorkflowKitListSchema`. */
export const WORKFLOW_KIT_FENCE = 'aidev-workflow-kit';
/** `files`: trần file của kit trong repo phải qua AI; một mục cũng không thể dùng nhiều hơn. */
export const WORKFLOW_KIT_LIST_LIMITS = { items: 30, files: 60, title: 200, note: 500 } as const;

const text = (max: number) => z.string().transform((s) => redactSecrets(s.trim())).pipe(z.string().min(1).max(max));
/** `fit`: chuyển được trọn; `partial`: một phần; `none`: không hợp, nên không soạn được. */
export const WORKFLOW_FITS = ['fit', 'partial', 'none'] as const;

export const WorkflowKitEntrySchema = z.object({
  id: WorkflowIdSchema,
  title: text(WORKFLOW_KIT_LIST_LIMITS.title),
  /** Việc workflow này làm. */
  does: text(WORKFLOW_KIT_LIST_LIMITS.note),
  /** File của kit mà workflow này dựa vào, viết đúng như trong mục lục đã gửi. */
  files: z.array(z.string().min(1).max(1000)).min(1).max(WORKFLOW_KIT_LIST_LIMITS.files),
  /** `id` của các workflow phải chạy trước. App không tự chạy nối: người dùng tự mở session kế. */
  after: z.array(WorkflowIdSchema).max(WORKFLOW_KIT_LIST_LIMITS.items).default([]),
  fit: z.enum(WORKFLOW_FITS),
  reason: text(WORKFLOW_KIT_LIST_LIMITS.note),
});
export type WorkflowKitEntry = z.infer<typeof WorkflowKitEntrySchema>;

/**
 * Tên để gọi các file đính kèm của cả chat: file trùng tên thêm số theo thứ tự đính kèm, vì hai kit hay cùng có `SKILL.md` mà app không biết file
 * nằm ở thư mục nào. Lúc gửi và lúc kiểm đều phải đếm từ đầu chat, nếu không thì cùng một tên chỉ hai file khác nhau.
 */
export function attachedNames(names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n === 1 ? name : `${name} (${n})`;
  });
}

/** Khoá lạ được bỏ qua chứ không làm hỏng cả danh sách. Chữ giống khoá đã che, trừ `files`: phải giữ nguyên để so với mục lục. */
export const WorkflowKitListSchema = z.object({ workflows: z.array(WorkflowKitEntrySchema).min(1).max(WORKFLOW_KIT_LIST_LIMITS.items) });
export type WorkflowKitList = z.infer<typeof WorkflowKitListSchema>;

/** `item`: vị trí trong danh sách, từ 0. `name` đã che khoá. `after_loop`: mục này phải chờ chính nó. */
export type WorkflowKitListProblem = { item: number; reason: 'duplicate_id' | 'unknown_file' | 'unknown_after' | 'after_loop'; name: string };

/** Những chỗ AI viết sai mà khuôn không bắt được. `files`: mục lục đã gửi cho AI. */
export function kitListProblems({ workflows }: WorkflowKitList, files: ReadonlySet<string>): WorkflowKitListProblem[] {
  const byId = new Map(workflows.map((w) => [w.id, w]));
  const waitsForItself = (id: string): boolean => {
    const seen = new Set<string>();
    const next = [...(byId.get(id)?.after ?? [])];
    for (let at = next.pop(); at !== undefined; at = next.pop()) {
      if (at === id) return true;
      if (!seen.has(at)) next.push(...(byId.get(at)?.after ?? []));
      seen.add(at);
    }
    return false;
  };
  return workflows.flatMap((w, item): WorkflowKitListProblem[] => [
    ...(workflows.findIndex((x) => x.id === w.id) < item ? [{ item, reason: 'duplicate_id' as const, name: w.id }] : []),
    ...w.files.filter((f) => !files.has(f)).map((name) => ({ item, reason: 'unknown_file' as const, name: redactSecrets(name) })),
    ...w.after.filter((a) => !byId.has(a)).map((name) => ({ item, reason: 'unknown_after' as const, name })),
    ...(waitsForItself(w.id) ? [{ item, reason: 'after_loop' as const, name: w.id }] : []),
  ]);
}
