// Khối memory của bước `agent` (F06 R1, F15 R22, R26; T-06-55): hỏi `ctx.memory.select` một lần trước message đầu. Bước không tự
// đọc kho; chọn mục, đóng khối, ghi `memory_usage` và dùng lại khối cũ (R27, R54) là việc của `service-memory`.
import type { AgentStep, ModelInfo } from '@aidev/contracts';
import type { StepContext } from '@aidev/kernel';

/** Provider không liệt kê model đang dùng: `contextTokens` vắng nên trần tính theo cửa sổ mặc định (F15 R46). */
const unknownModel = (role: string): ModelInfo => ({ id: role, family: 'unknown', capabilities: { structuredOutput: false, effort: [] }, costTier: 'mid' });

type Ctx = Pick<StepContext<AgentStep['with']>, 'agents' | 'config' | 'memory' | 'session' | 'step' | 'stepRunId'>;

/**
 * Khối để đặt đầu message; null = không chèn. Không hỏi khi bước tắt memory, session không có project, hay bước là chat (chat
 * chưa nhận memory ở Phase 2, Q1-F15-2). Memory là phần tham khảo: chọn lỗi thì bước vẫn chạy, không có khối (F15 R18);
 * engine-host ghi lỗi đó ra log.
 */
export async function memoryBlock(ctx: Ctx): Promise<string | null> {
  const { memory, profile, role } = ctx.config;
  if (memory === 'off' || ctx.session.projectId === null || ctx.step.loop === 'input') return null;
  try {
    const model = (await ctx.agents.model?.(role)) ?? unknownModel(role);
    return (await ctx.memory.select({ stepRunId: ctx.stepRunId, stepId: ctx.step.id, role, profile, model, config: memory })).block;
  } catch {
    return null;
  }
}
