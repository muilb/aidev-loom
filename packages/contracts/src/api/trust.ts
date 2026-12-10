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

/**
 * Trạng thái tin cậy của project (F12 R2, R2b, R22): `untrusted` = đã thêm nhưng chưa tin cậy (ví dụ "Để sau"),
 * `needs_retrust` = tập lệnh ở commit cấu hình khác tập đã tin cậy. `untrusted` không tạo được session có bước `check`.
 */
export const TRUST_STATES = ['untrusted', 'trusted', 'needs_retrust'] as const;
export const TrustStateSchema = z.enum(TRUST_STATES);
export type TrustState = z.infer<typeof TrustStateSchema>;

/** Sha của commit git (SHA-1 hoặc SHA-256). */
export const CommitShaSchema = z.string().regex(/^[0-9a-f]{40,64}$/);

/** Commit gần nhất đổi file chứa lệnh (`git log -1`, F12 R2b) — màn tin cậy lại hiện kèm mỗi mục diff. */
export const TrustLastCommitSchema = z.strictObject({ sha: CommitShaSchema, author: z.string().max(320) });
const TrustDiffItemSchema = TrustCommandSchema.extend({ lastCommit: TrustLastCommitSchema });

/**
 * `project.trustInfo` (F12 R2, R2b): commit cấu hình đọc bằng git cục bộ (không fetch) + toàn bộ lệnh + hai hash mà
 * `project.trust` phải gửi lại. `diff` chỉ khi `needs_retrust` (Phase 1 không có `diff`).
 */
export const TrustInfoSchema = z.strictObject({
  state: TrustStateSchema,
  configSha: CommitShaSchema.nullable(),
  commandsHash: z.string().regex(/^[0-9a-f]{64}$/),
  files: z.array(z.string().max(260)).max(500),
  commands: z.array(TrustCommandSchema).max(500),
  diff: z
    .strictObject({
      added: z.array(TrustDiffItemSchema).max(500),
      changed: z.array(z.strictObject({ before: TrustCommandSchema, after: TrustCommandSchema, lastCommit: TrustLastCommitSchema })).max(500),
      removed: z.array(TrustDiffItemSchema).max(500),
    })
    .optional(),
});
export type TrustInfo = z.infer<typeof TrustInfoSchema>;
