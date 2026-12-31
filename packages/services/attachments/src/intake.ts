// Nhận bản nháp đính kèm (F18 R6, R7, R18). Engine tự kiểm hết, không tin cửa sổ: loại theo nội dung, cỡ theo phần đầu file.
import { ApiFailure, apiError, type Attachment, ATTACHMENT_LIMITS, type AttachmentErrorReason, type Id, type TextEncoding } from '@aidev/contracts';
import { sensitiveRepoPath } from '@aidev/kernel';
import { readImageHead } from './image-head.ts';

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

export function accept(id: Id, { name, data }: DraftInput): Accepted {
  if (isSensitive(name)) refuse('sensitive_name');
  if (data.byteLength === 0) refuse('empty_file');
  const head = readImageHead(data);
  if (!head) refuse('unsupported_type');
  const { imageBytes, imageEdge } = ATTACHMENT_LIMITS;
  if (data.byteLength > imageBytes) refuse('image_too_large', { limit: imageBytes, actual: data.byteLength });
  const edge = Math.max(head.width, head.height);
  if (edge > imageEdge) refuse('image_too_large', { limit: imageEdge, actual: edge });
  return { attachment: { id, kind: 'image', name, bytes: data.byteLength, ...head }, data };
}
