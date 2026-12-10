// Loại cửa sổ renderer (F16 R12, T-16-11). Desktop mở cửa sổ phụ tại
// `aidev://app/index.html?window=session&sessionId=<ULID>` (apps/desktop session-window.ts); không có `window` = cửa sổ chính.
import { IdSchema } from '@aidev/contracts';

export type WindowMode = { kind: 'main' } | { kind: 'session'; sessionId: string | null };

/** Đọc loại cửa sổ từ query. `sessionId` sai dạng ULID → cửa sổ phụ trang trống (không mở nhầm cửa sổ chính). */
export function parseWindowMode(search: string): WindowMode {
  const params = new URLSearchParams(search);
  if (params.get('window') !== 'session') return { kind: 'main' };
  const id = IdSchema.safeParse(params.get('sessionId'));
  return { kind: 'session', sessionId: id.success ? id.data : null };
}
