// Đưa một file người dùng chọn thành bản nháp ở engine (F18 R6): ảnh thì vẽ lại trước, còn lại gửi nguyên cho engine nhận loại.
import { ATTACHMENT_LIMITS, type Attachment, type TextEncoding } from '@aidev/contracts';
import type { EngineTransport } from '../../engine/transport.ts';
import { imageHead } from './image-head.ts';
import { AttachmentProblem } from './problem.ts';
import { redrawImage } from './redraw.ts';

/** Đủ cho mọi loại trừ JPEG; JPEG nhận ra ở hai byte đầu. */
const HEAD_BYTES = 32;

async function isImage(file: File): Promise<boolean> {
  if (file.type.startsWith('image/')) return true;
  const start = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
  return imageHead(start) !== null || (start[0] === 0xff && start[1] === 0xd8);
}

/** Tên hợp với `AttachmentNameSchema`. */
export const attachmentName = (name: string): string => name.replace(/[\\/\p{Cc}]/gu, '_').slice(-255) || '_';

export async function sendDraft(engine: EngineTransport, file: File, encoding?: TextEncoding): Promise<Attachment> {
  if (file.size === 0) throw new AttachmentProblem('empty_file');
  const image = await isImage(file);
  if (!image && file.size > ATTACHMENT_LIMITS.textBytes) throw new AttachmentProblem('text_too_large');
  const data = image ? await redrawImage(file) : new Uint8Array(await file.arrayBuffer());
  return (await engine.call('attachment.add', { name: attachmentName(file.name), data, ...(encoding && { encoding }) })).attachment;
}
