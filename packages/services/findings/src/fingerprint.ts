// Định danh ổn định của finding qua các vòng (02 §10.3): `sha256(source_kind ‖ file ‖ message chuẩn hoá)`.
import { createHash } from 'node:crypto';
import { normalizeFile } from '@aidev/kernel';

/** Vị trí dòng / cột trong message: `:12`, `:12:5`, `(12,5)`, `line 12`, `dòng 12`, `L12`. */
const LINE_REFS = /:\d+(?::\d+)?\b|\(\d+(?:,\s*\d+)?\)|\b(?:line|ln|l|dòng)\s*\.?\s*\d+\b/giu;

/** Message chuẩn hoá: chữ thường, bỏ số dòng, gộp khoảng trắng (02 §10.3). */
export function normalizeMessage(message: string): string {
  return message.toLowerCase().replace(LINE_REFS, ' ').replace(/\s+/g, ' ').trim();
}

export function fingerprint(source: string, file: string | null, message: string): string {
  return createHash('sha256').update(`${source}\u0000${normalizeFile(file)}\u0000${normalizeMessage(message)}`).digest('hex');
}
