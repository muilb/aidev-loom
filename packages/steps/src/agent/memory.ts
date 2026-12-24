// Khối memory của bước `agent` (F06 R1, F15 R22; T-15-23): hỏi `ctx.memory.select` một lần trước lượt đầu của step run. Bước không tự
// đọc kho và không sửa khối: resume và vòng sửa cùng tập unit nhận lại đúng từng byte từ cổng (F15 R27, R54).
import type { AgentStep } from '@aidev/contracts';
import type { StepContext } from '@aidev/kernel';

type Ctx = Pick<StepContext<AgentStep['with']>, 'agents' | 'config' | 'memory' | 'project' | 'step' | 'stepRunId'>;

/**
 * Khối đã đóng khung, hay null = không chèn. Chat (`loop: input`) không nhận memory ở Phase 2 (Q1-F15-2); session không project không có
 * kho nào để đọc; không biết model của bước (snapshot thiếu agent) thì lượt cũng không chạy được, nên không chọn.
 */
export async function memoryBlock(ctx: Ctx): Promise<string | null> {
  if (ctx.step.loop === 'input' || ctx.project === null) return null;
  const { role, profile, memory } = ctx.config;
  const model = (await ctx.agents.model?.(role)) ?? null;
  if (!model) return null;
  return (await ctx.memory.select({ stepRunId: ctx.stepRunId, stepId: ctx.step.id, role, profile, model, config: memory })).block;
}
