// Một ô đính kèm và trạng thái chung của các ô ở một ô nhập (F18 R2, §5).
import type { Attachment, AttachmentLimitProblem, AttachmentRef, TextEncoding } from '@aidev/contracts';
import type { AttachmentProblemReason } from './problem.ts';

/** Lấy từ đâu: file người dùng đưa vào (giữ lại để đọc bằng bảng mã khác), hay đính kèm đã gửi của session khác. */
export type AttachmentSource = { file: File; folder?: boolean } | { from: AttachmentRef };
/** `gone`: file nguồn đã dọn. Ô chỉ để báo tên, không gửi và không chặn gửi (R21). */
export type AttachmentResult = { status: 'ready'; attachment: Attachment } | { status: 'failed'; reason: AttachmentProblemReason } | { status: 'gone' };
/** `encoding`: bảng mã người dùng đã chọn; vắng = để engine tự nhận. */
export type AttachmentItem = { key: number; name: string; source?: AttachmentSource; encoding?: TextEncoding } & ({ status: 'working' } | AttachmentResult);

/** `blocked`: có ô không nhận được hoặc vượt trần. Chưa bỏ ra thì chưa gửi, để không gửi thiếu so với những gì đang thấy. */
export type AttachmentsState = 'empty' | 'working' | 'blocked' | 'ready';

export const readyOnes = (items: readonly AttachmentItem[]): Attachment[] => items.flatMap((i) => (i.status === 'ready' ? [i.attachment] : []));

export function stateOf(items: readonly AttachmentItem[], limit: AttachmentLimitProblem | null): AttachmentsState {
  if (items.some((i) => i.status === 'working')) return 'working';
  if (limit || items.some((i) => i.status === 'failed')) return 'blocked';
  return readyOnes(items).length > 0 ? 'ready' : 'empty';
}

let lastKey = 0;
/** Khoá không trùng trong cả cửa sổ: các ô được giữ lại qua nhiều lần dựng ô nhập. */
export const newKey = (): number => ++lastKey;

/** Có sẵn khi mở ô nhập: đính kèm đã gửi ở session khác, hay file app tự soạn. */
export type Prefilled = AttachmentRef | File;

/** Ô cho đính kèm có sẵn: loại đã gửi thì chép thành bản nháp mới (R21), đã dọn thì khỏi hỏi engine. */
export function copiedItem(ref: Prefilled): AttachmentItem {
  if (ref instanceof File) return { key: newKey(), name: ref.name, source: { file: ref }, status: 'working' };
  return { key: newKey(), name: ref.name, source: { from: ref }, status: ref.state === 'cleaned' ? 'gone' : 'working' };
}

export const copiedFrom = (item: AttachmentItem): string | undefined => (item.source && 'from' in item.source ? item.source.from.id : undefined);
export const fileOf = (item: AttachmentItem): File | undefined => (item.source && 'file' in item.source ? item.source.file : undefined);
