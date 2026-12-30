// Thông tin model và cách đọc danh sách model của một provider (01 §3.3, 02 §5, F12 R6).
import { z } from 'zod';
import { IMAGE_CAPABILITIES } from './attachment.ts';

export const EffortSchema = z.enum(['low', 'medium', 'high']);
export type Effort = z.infer<typeof EffortSchema>;

/** Năng lực tầng model (01 §3.3). `listModels()` trả về; có danh sách tĩnh dự phòng. */
export const ModelInfoSchema = z.object({
  /** Id thật của vendor. */
  id: z.string().min(1),
  /** Tên ngắn ('opus', 'sonnet') — cho phép ghi ngắn trong workflow; đổi sang `id` lúc resolve. */
  alias: z.string().min(1).optional(),
  /** Nhóm để so "khác model" (diversity). */
  family: z.string().min(1),
  capabilities: z.object({
    structuredOutput: z.boolean(),
    effort: z.array(EffortSchema),
    /** Có thể thiếu ở `listModels()` (Claude không trả); cập nhật sau lượt đầu (`modelUsage.contextWindow`). */
    contextTokens: z.number().int().positive().optional(),
    ...IMAGE_CAPABILITIES,
  }),
  costTier: z.enum(['low', 'mid', 'high']),
});
export type ModelInfo = z.infer<typeof ModelInfoSchema>;

/**
 * Đọc danh sách model của tài khoản mà không qua bản đã nhớ (F12 R6): engine giữ bản đã biết và quyết định lúc nào đọc lại. Provider khai
 * đủ cả ba; vắng (provider giả) → engine chỉ dùng `listModels()`.
 */
export interface ProviderModelSource {
  /** Mỗi lần gọi là một lần đọc thật, không tốn token. Không đọc được → ném lỗi, không trả danh sách dự phòng. */
  readModels(): Promise<ModelInfo[]>;
  /** Danh sách dự phòng khi chưa đọc được lần nào. */
  readonly fallbackModels: readonly ModelInfo[];
  /** Dấu để biết đã đổi tài khoản; null = chưa đăng nhập. Mã băm, không dùng email; chỉ dùng trong engine, không ghi log hay đưa ra API. */
  accountMark(): string | null;
  /**
   * `true`: dấu có thể đổi dù vẫn tài khoản cũ (Codex tự làm mới đăng nhập), nên bản cũ được giữ để hiện trong lúc đọc lại. Vắng = dấu đổi là
   * đổi tài khoản, bản cũ bị bỏ.
   */
  readonly accountMarkCanDrift?: boolean;
}
