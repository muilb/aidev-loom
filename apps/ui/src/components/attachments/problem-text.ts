// Câu báo cho từng lý do, kèm cách sửa (F18 §5). Số trong câu luôn lấy từ `ATTACHMENT_LIMITS`.
import { ATTACHMENT_LIMITS, ATTACHMENTS_PER_INPUT, type AttachmentLimitProblem } from '@aidev/contracts';
import type { TFunction } from 'i18next';
import { tKey } from '../../i18n/keys.ts';
import { formatBytes } from '../bytes.ts';
import type { AttachmentProblemReason } from './problem.ts';

const L = ATTACHMENT_LIMITS;
const FAILED = tKey('f18:problem.failed');
/** Đủ mọi lý do: thêm lý do ở `contracts` mà quên ở đây thì không qua kiểm kiểu. */
const PROBLEMS = {
  unsupported_type: tKey('f18:problem.unsupportedType'),
  sensitive_name: tKey('f18:problem.sensitiveName'),
  empty_file: tKey('f18:problem.emptyFile'),
  image_too_large: tKey('f18:problem.imageTooLarge'),
  text_too_large: tKey('f18:problem.textTooLarge'),
  unreadable_text: tKey('f18:problem.unreadableText'),
  source_too_large: tKey('f18:problem.sourceTooLarge'),
  too_many_pixels: tKey('f18:problem.tooManyPixels'),
  unreadable_image: tKey('f18:problem.unreadableImage'),
  folder: tKey('f18:problem.folder'),
  too_many_drafts: tKey('f18:problem.tooManyDrafts'),
  failed: FAILED,
  // Chỉ có lúc gửi, không có lúc thêm một file: màn gửi có câu riêng.
  unknown_attachment: FAILED,
  request_not_used: FAILED,
  too_many_images: FAILED,
  too_many_texts: FAILED,
  too_many_session_images: FAILED,
  too_much_text: FAILED,
} as const satisfies Record<AttachmentProblemReason, string>;
const SIZES: Partial<Record<AttachmentProblemReason, number>> = { image_too_large: L.imageBytes, text_too_large: L.textBytes, source_too_large: L.sourceImageBytes };

export function problemText(t: TFunction<'f18'>, reason: AttachmentProblemReason, locale: string): string {
  return t(PROBLEMS[reason], { limit: L.drafts, size: formatBytes(SIZES[reason] ?? 0, locale), pixels: L.sourceImagePixels.toLocaleString(locale) });
}

const LIMITS = {
  too_many_images: tKey('f18:limit.images'),
  too_many_texts: tKey('f18:limit.texts'),
  too_many_session_images: tKey('f18:limit.sessionImages'),
  too_much_text: tKey('f18:limit.text'),
} as const;

export function limitText(t: TFunction<'f18'>, { reason, limit, actual }: AttachmentLimitProblem, locale: string): string {
  const [max, now, over] = [limit, actual, actual - limit].map((n) => n.toLocaleString(locale));
  return t(LIMITS[reason], { limit: max, actual: now, over });
}

export const tooManyText = (t: TFunction<'f18'>): string => t('f18:limit.once', { limit: ATTACHMENTS_PER_INPUT });
