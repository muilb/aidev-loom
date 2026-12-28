// Loại cửa sổ renderer (F16 R12, T-16-11; §4.9, T-16-41). Desktop mở cửa sổ phụ tại
// `aidev://app/index.html?window=session&sessionId=<ULID>` (session-window.ts) và cửa sổ project tại
// `?window=project&projectId=<ULID>` (work-windows.ts); không có `window` = cửa sổ chính.
import { IdSchema } from '@aidev/contracts';

export type WindowMode = { kind: 'main' } | { kind: 'session'; sessionId: string | null } | { kind: 'project'; projectId: string | null };

/** Đọc loại cửa sổ từ query. Id sai dạng ULID → `null`: cửa sổ đó hiện trang trống, không mở nhầm thành cửa sổ chính. */
export function parseWindowMode(search: string): WindowMode {
  const params = new URLSearchParams(search);
  const id = (name: string): string | null => {
    const parsed = IdSchema.safeParse(params.get(name));
    return parsed.success ? parsed.data : null;
  };
  switch (params.get('window')) {
    case 'session':
      return { kind: 'session', sessionId: id('sessionId') };
    case 'project':
      return { kind: 'project', projectId: id('projectId') };
    default:
      return { kind: 'main' };
  }
}
