// Lý do một ô đính kèm không nhận được: lý do của engine, cộng các lý do cửa sổ tự thấy trước khi gửi.
import { ATTACHMENT_ERROR_REASONS, type ApiError } from '@aidev/contracts';
import { toApiError } from '../../engine/transport.ts';

export const ATTACHMENT_PROBLEMS = [...ATTACHMENT_ERROR_REASONS, 'source_too_large', 'too_many_pixels', 'unreadable_image', 'folder', 'failed'] as const;
export type AttachmentProblemReason = (typeof ATTACHMENT_PROBLEMS)[number];

export class AttachmentProblem extends Error {
  readonly reason: AttachmentProblemReason;
  constructor(reason: AttachmentProblemReason) {
    super(reason);
    this.reason = reason;
  }
}

/** Engine từ chối lệnh gửi vì đính kèm. Màn đã kiểm trước, nên thường là bản nháp không còn (app vừa mở lại). */
export const isAttachmentError = (e: Pick<ApiError, 'reason'>): boolean => ATTACHMENT_ERROR_REASONS.some((r) => r === e.reason);

/** Lỗi lạ thành `failed`: người dùng thử lại được, không hiện câu chữ của lỗi. */
export function problemReason(e: unknown): AttachmentProblemReason {
  if (e instanceof AttachmentProblem) return e.reason;
  const { reason } = toApiError(e);
  return ATTACHMENT_ERROR_REASONS.find((r) => r === reason) ?? 'failed';
}
