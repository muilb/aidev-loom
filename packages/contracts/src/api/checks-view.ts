// Nội dung một `checks.yaml` đưa lên màn hình (F08 §6, F12 R23 tab Checks): `project.checks` và `project.checkDraft` dùng chung. Chỉ type + schema.
import { z } from 'zod';
import { CHECK_LIMITS, CheckDefSchema, CheckNameSchema } from '../checks.ts';

/** `CheckDef` dạng schema (hiển thị ở `project.checks`, Projects › tab Checks). */
export const CheckDefViewSchema = z.strictObject({
  name: CheckNameSchema,
  run: CheckDefSchema.shape.run,
  setup: CheckDefSchema.shape.setup,
  timeoutSec: z.number().int().min(1).max(CHECK_LIMITS.maxTimeoutSec),
  exclusive: CheckNameSchema.optional(),
  continueOnFail: z.boolean(),
  retryOnFlaky: z.number().int().min(0).max(CHECK_LIMITS.maxRetryOnFlaky),
});

/** Mọi thứ trong một `checks.yaml` để màn hình hiện đủ: `project.checks` (bản ở commit) và `project.checkDraft` (bản nháp) dùng chung. */
export const ChecksFileViewSchema = z.strictObject({
  checks: z.array(CheckDefViewSchema).max(CHECK_LIMITS.maxChecks),
  /** Tên biến env → tên thư mục cache dùng chung (F08 R1b). */
  sharedCache: z.record(z.string().max(100), z.string().max(40)),
  cacheDirs: z.array(z.string().max(260)).max(50),
});
export type ChecksFileView = z.infer<typeof ChecksFileViewSchema>;
