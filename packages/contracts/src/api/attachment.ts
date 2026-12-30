// Lệnh và query của đính kèm (F18 §6, 02 §11). Chỉ màn hình gọi được (INV-10).
import { z } from 'zod';
import { ATTACHMENT_LIMITS, AttachmentIdsSchema, AttachmentNameSchema, AttachmentSchema, ATTACHMENTS_PER_INPUT, TextEncodingSchema } from '../attachment.ts';
import { IdSchema } from '../common.ts';
import { endpoint, OkOutputSchema } from './endpoint.ts';

/** So theo nhãn kiểu, không `instanceof`: byte đi qua preload có thể thuộc bối cảnh JS khác. */
const isBytes = (v: unknown): v is Uint8Array<ArrayBuffer> => Object.prototype.toString.call(v) === '[object Uint8Array]';
const bytes = (max: number) => z.custom<Uint8Array<ArrayBuffer>>((v) => isBytes(v) && v.byteLength <= max, { message: 'bytes' });

export const AttachmentRefInputSchema = z.strictObject({ id: IdSchema });

export const attachmentCommands = {
  /**
   * Nhận một bản nháp vào thư mục tạm của app (R18). Engine tự nhận loại theo nội dung của `data`. `encoding`: người dùng chọn lại bảng
   * mã; vắng = engine tự nhận. Bản nháp cũ của cùng file thì màn hình tự bỏ.
   */
  'attachment.add': endpoint(
    z.strictObject({ name: AttachmentNameSchema, data: bytes(ATTACHMENT_LIMITS.textBytes), encoding: TextEncodingSchema.optional() }),
    z.strictObject({ attachment: AttachmentSchema }),
  ),
  /**
   * Chép đính kèm đã gửi thành bản nháp mới, để dùng lại mà không phụ thuộc session cũ (R16 "đính kèm lại", R20, R21). `gone`: tên các
   * file đã dọn, không chép được.
   */
  'attachment.copy': endpoint(
    z.strictObject({ ids: AttachmentIdsSchema }),
    z.strictObject({ attachments: z.array(AttachmentSchema).max(ATTACHMENTS_PER_INPUT), gone: z.array(AttachmentNameSchema).max(ATTACHMENTS_PER_INPUT) }),
  ),
  /** Chỉ xoá được bản nháp; bản nháp không còn thì vẫn thành công. */
  'attachment.remove': endpoint(AttachmentRefInputSchema, OkOutputSchema),
} as const;

export const attachmentQueries = {
  /** Nội dung để xem: bản nháp hoặc đính kèm đã gửi. Chữ là bản đã che, đúng chữ gửi cho AI (R8). Đã dọn → `not_found`, `reason: cleaned`. */
  'attachment.get': endpoint(
    AttachmentRefInputSchema,
    z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('image'), attachment: AttachmentSchema, data: bytes(ATTACHMENT_LIMITS.imageBytes) }),
      z.strictObject({ kind: z.literal('text'), attachment: AttachmentSchema, text: z.string().max(ATTACHMENT_LIMITS.textBytes) }),
    ]),
  ),
} as const;
