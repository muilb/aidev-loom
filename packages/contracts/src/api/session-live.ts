// Phần "đang diễn ra" của một session mà màn hình cần khi mở lại (F03 R4d, 02 §11; T-04-36): khối chữ đang viết và tin
// chat đã gửi mà chưa chạy. Trả kèm trang mới nhất của `session.transcript`, đọc cùng một lúc với trang đó.
import { z } from 'zod';
import { AttachmentRefSchema, ATTACHMENTS_PER_INPUT } from '../attachment.ts';
import { IdSchema } from '../common.ts';
import { PARTIAL_TEXT_LIMITS } from '../partial-text.ts';

const count = z.number().int().nonnegative();

/** Khối chữ dở: step run, lượt (đếm từ 1) và khối (đếm từ 0 trong lượt). Chung cho `text_partial`, `text_partial_end` và bản hiện tại. */
export const PartialTextHeadSchema = z.strictObject({
  stepRunId: IdSchema,
  turn: z.number().int().positive(),
  block: count,
});

/** Số thứ tự bản vá `text_partial` trong một khối: 1, 2, 3… liền nhau (02 §11). */
export const PartialTextSeqSchema = z.number().int().positive();

/**
 * Bản hiện tại của khối đang viết: đúng phần engine ĐÃ đẩy (đã che, đã ổn định), không có chữ thô. `seq` = số bản vá đã gộp
 * vào `text`; client bỏ bản vá có `seq` ≤ số này, ghép tiếp từ `seq + 1` (`partialPatchOrder`). Chỉ ở bộ nhớ của engine.
 */
export const PartialTextSnapshotSchema = PartialTextHeadSchema.extend({
  seq: PartialTextSeqSchema,
  text: z.string().min(1).max(PARTIAL_TEXT_LIMITS.maxChars),
});
export type PartialTextSnapshot = z.infer<typeof PartialTextSnapshotSchema>;

/**
 * Tin chat đã gửi (`input.submit`) mà lượt của nó chưa mở: session đang xếp hàng, chờ lượt provider hay chờ hạn mức. Chữ đã
 * che như mục `user` của transcript. Lượt mở → mục `user` thay chỗ và engine không trả tin này nữa.
 */
export const QueuedInputSchema = z.strictObject({
  stepRunId: IdSchema,
  text: z.string().min(1),
  attachments: z.array(AttachmentRefSchema).min(1).max(ATTACHMENTS_PER_INPUT).optional(),
});
export type QueuedInput = z.infer<typeof QueuedInputSchema>;

/** `null` = không có. Khối đã đóng (kể cả bị ngắt, F03 R4c) không có ở đây. */
export const SessionLiveSchema = z.strictObject({
  partial: PartialTextSnapshotSchema.nullable(),
  queuedInput: QueuedInputSchema.nullable(),
});
export type SessionLive = z.infer<typeof SessionLiveSchema>;
