// Thẻ nháp (F17 R42–R45, F04 R11): việc chưa có trên bảng, do agent soạn trong chat hoặc đổi từ bảng dán và file. Ở đây chỉ có hình dạng;
// đọc và kiểm khối nằm riêng.
import { z } from 'zod';
import { IdSchema } from '../common.ts';
import { WorkflowIdSchema } from '../workflow.ts';
import { CARD_LIMITS } from './card.ts';
import { Sha256Schema } from './settings.ts';

export const DRAFT_LIMITS = {
  /** Số thẻ trong một khối agent trả về (R43). */
  chat: 20,
  /** Số thẻ một lần từ bảng dán hoặc file (R47), cũng là trần của một lần tạo. */
  file: 200,
  /** Lý do chọn cỡ, và dòng "Từ đâu". */
  note: 1000,
  /** Phần app gửi kèm trong một tin "Soạn thẻ" (F04 R11). */
  attachment: 8000,
} as const;

/**
 * Tên của khối thẻ nháp trong câu trả lời: khối mã Markdown mở bằng ba dấu huyền và tên này, bên trong là JSON theo `DraftBlockSchema`. Chỉ đọc ở
 * câu trả lời của lượt "Soạn thẻ"; từ hai khối trở lên là sai khuôn (R43).
 */
export const DRAFT_FENCE = 'aidev-cards';

/** Phần kèm của nút nào: "Soạn thẻ" (R43) hay "Nhờ AI gợi ý" (R49). */
export type AttachedKind = 'draft-cards' | 'sprint-suggestion';

/**
 * Dòng ngăn câu người dùng với phần app gửi kèm. Hai số là độ dài của câu người dùng và của phần kèm, tính bằng đơn vị UTF-16: chữ người dùng
 * dán có sẵn dấu này thì số không khớp, nên cả tin vẫn chỉ là chữ (AC-04-17).
 */
export const attachDivider = (kind: AttachedKind, userLength: number, attachmentLength: number): string => `<!-- aidev:${kind}/1 ${userLength} ${attachmentLength} -->`;
export const draftDivider = (userLength: number, attachmentLength: number): string => attachDivider('draft-cards', userLength, attachmentLength);

/** Cỡ L phải chia nhỏ nên agent không được trả về (R43). */
export const DRAFT_SIZES = ['S', 'M'] as const;

/**
 * Một thẻ agent soạn. Không có người phụ trách hay sprint: khoá lạ bị từ chối. `after`: số thứ tự (từ 1) của các thẻ đứng trước trong cùng khối
 * mà thẻ này phải làm sau (R46). `from`: dòng "Từ đâu", chỉ để đối chiếu, không lưu vào thẻ.
 */
export const DraftCardSchema = z.strictObject({
  title: z.string().trim().min(1).max(CARD_LIMITS.title),
  request: z.string().max(CARD_LIMITS.request).refine((s) => s.trim() !== '', { message: 'blank' }),
  criteria: z.array(z.string().trim().min(1).max(CARD_LIMITS.criterion).regex(/^[^\r\n]*$/, 'single_line')).min(1).max(CARD_LIMITS.criteria),
  size: z.enum(DRAFT_SIZES),
  sizeReason: z.string().trim().min(1).max(DRAFT_LIMITS.note),
  workflow: WorkflowIdSchema,
  after: z.array(z.number().int().positive().max(DRAFT_LIMITS.chat)).max(DRAFT_LIMITS.chat).default([]),
  from: z.string().trim().min(1).max(DRAFT_LIMITS.note),
});
export type DraftCard = z.infer<typeof DraftCardSchema>;
export const DraftBlockSchema = z.strictObject({ cards: z.array(DraftCardSchema).min(1).max(DRAFT_LIMITS.chat) });
export type DraftBlock = z.infer<typeof DraftBlockSchema>;

/**
 * Danh sách nháp đến từ đâu: lượt chat có khối thẻ, hoặc mã băm của chữ trong file hay bảng dán. Là một phần của mã gửi (plan F17 §12.2).
 * `turn` đếm lại từ 1 ở mỗi lần chạy bước (chat hỏng rồi "Tiếp tục chat", F04 R9b), nên phải kèm `stepRunId`.
 */
export const DraftSourceSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('chat'), sessionId: IdSchema, stepRunId: IdSchema, turn: z.number().int().positive() }),
  z.strictObject({ kind: z.literal('file'), hash: Sha256Schema }),
]);
export type DraftSource = z.infer<typeof DraftSourceSchema>;

/** Vị trí của thẻ trong danh sách nháp, từ 0; bỏ chọn thẻ khác thì số này không đổi. */
export const DraftIndexSchema = z.number().int().nonnegative().max(DRAFT_LIMITS.file - 1);
