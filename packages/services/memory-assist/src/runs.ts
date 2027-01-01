// Bảng `memory_group_runs` (F15 R47): token của từng lượt "Nhờ AI gom nhóm", kể cả lượt lỗi. Không có chữ nào của ghi nhớ hay câu trả lời.
import type { AgentChoice, AgentErrorCode, Usage4 } from '@aidev/contracts';
import { type KernelServices, newId } from '@aidev/kernel';

/** `tool_used`: AI gọi một tool thay vì chỉ trả lời. */
export type AssistError = AgentErrorCode | 'tool_used';

export const groupRuns = ({ db, now }: Pick<KernelServices, 'db' | 'now'>) => ({
  add(r: AgentChoice & { projectId: string; usage: Usage4; error: AssistError | null }): void {
    const at = now();
    db.prepare(`INSERT INTO memory_group_runs (id, project_id, provider, model, input_tokens, output_tokens, cache_read, cache_write, error_code, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(newId(at), r.projectId, r.provider, r.model, r.usage.input, r.usage.output, r.usage.cacheRead, r.usage.cacheWrite, r.error, at);
  },
});
