// Lệnh khai báo trong `.aidev/` cần dev tin cậy (F12 R2, R2b; INV-21). Dùng chung cho `project.register` / `project.trust`
// và lỗi API `trust_required` (02 §13).
import { z } from 'zod';
import { IdSchema } from '../common.ts';

/** Một lệnh sẽ chạy trên máy (check `run` / `setup`, guard `run`). */
export const TrustCommandSchema = z.strictObject({
  kind: z.enum(['check.run', 'check.setup', 'guard.run']),
  name: z.string().min(1).max(100),
  run: z.string().max(8000),
  file: z.string().max(260),
});
export type TrustCommand = z.infer<typeof TrustCommandSchema>;

/**
 * Dữ liệu của lỗi `trust_required` (02 §13) và event cùng tên (F13 R1): tập lệnh ở commit cấu hình khác tập đã tin cậy.
 * `changed` mang cả lệnh cũ và mới (AC-12-25: màn tin cậy lại hiện lệnh cũ / mới).
 */
export const TrustDiffSchema = z.strictObject({
  projectId: IdSchema,
  added: z.array(TrustCommandSchema).max(500),
  changed: z.array(z.strictObject({ before: TrustCommandSchema, after: TrustCommandSchema })).max(500),
  removed: z.array(TrustCommandSchema).max(500),
});
export type TrustDiff = z.infer<typeof TrustDiffSchema>;
