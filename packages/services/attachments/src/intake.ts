// Nhận bản nháp đính kèm (F18 R6, R7, R18). Engine tự kiểm hết, không tin cửa sổ: loại theo nội dung, cỡ theo phần đầu file.
import { ApiFailure, apiError, type Attachment, ATTACHMENT_LIMITS, type AttachmentErrorReason, type Id, type TextEncoding } from '@aidev/contracts';
import { sensitiveRepoPath } from '@aidev/kernel';
import { type ImageHead, looksLikeImage, readImageHead } from './image-head.ts';
import { readText } from './text.ts';

export interface DraftInput {
  name: string;
  data: Uint8Array;
  encoding?: TextEncoding | undefined;
}
/** Bản engine giữ: phần mô tả, và đúng những byte sẽ xem, lưu, gửi. */
export interface Accepted {
  attachment: Attachment;
  data: Uint8Array;
}

export function refuse(reason: AttachmentErrorReason, details?: Record<string, string | number>): never {
  // Không ghi tên file vào lỗi: lỗi có thể vào log, mà tên hay có tên khách hàng (R23).
  throw new ApiFailure(apiError('validation_failed', `đính kèm: ${reason}`, { reason, ...(details ? { details } : {}) }));
}

/**
 * Tên thuộc danh sách nhạy cảm (02 §7.3). Ở đây chỉ có tên, không có thư mục, nên file đăng nhập của hai CLI cũng xét theo tên. Bỏ dấu
 * chấm và dấu cách cuối trước khi so, vì Windows coi như cùng một file.
 */
function isSensitive(name: string): boolean {
  const base = name.replace(/[. ]+$/, '');
  return ['', '.claude/', '.codex/'].some((dir) => sensitiveRepoPath(dir + base) !== null);
}

export function accept(id: Id, { name, data, encoding }: DraftInput): Accepted {
  if (isSensitive(name)) refuse('sensitive_name');
  if (data.byteLength === 0) refuse('empty_file');
  const { imageBytes } = ATTACHMENT_LIMITS;
  // Trước khi đi qua từng khối của ảnh.
  if (looksLikeImage(data) && data.byteLength > imageBytes) refuse('image_too_large', { limit: imageBytes, actual: data.byteLength });
  const head = readImageHead(data);
  return head ? acceptImage(id, name, data, head) : acceptText(id, name, data, encoding);
}

function acceptImage(id: Id, name: string, data: Uint8Array, head: ImageHead): Accepted {
  const { imageEdge } = ATTACHMENT_LIMITS;
  const edge = Math.max(head.width, head.height);
  if (edge > imageEdge) refuse('image_too_large', { limit: imageEdge, actual: edge });
  return { attachment: { id, kind: 'image', name, bytes: data.byteLength, ...head }, data };
}

/** Mang tên ảnh mà nội dung là chữ (SVG, trang báo lỗi tải về): người dùng tưởng đang gửi ảnh, nên không nhận như file chữ (§1, AC-18-04). */
const IMAGE_NAME = /\.(png|jpe?g|webp|gif|bmp|ico|avif|heic|svg)$/i;

function acceptText(id: Id, name: string, data: Uint8Array, chosen: TextEncoding | undefined): Accepted {
  const { textBytes } = ATTACHMENT_LIMITS;
  if (data.byteLength > textBytes) refuse('text_too_large', { limit: textBytes, actual: data.byteLength });
  const read = IMAGE_NAME.test(name) ? 'not_text' : readText(data, chosen);
  if (read === 'not_text') refuse('unsupported_type');
  if (read === 'unreadable') refuse('unreadable_text');
  const { text, masked, encoding } = read;
  if (text === '') refuse('empty_file'); // chỉ có dấu đầu file
  const kept = new TextEncoder().encode(text);
  return { attachment: { id, kind: 'text', name, mediaType: 'text/plain', bytes: kept.byteLength, chars: text.length, masked, encoding }, data: kept };
}
