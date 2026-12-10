// Cửa sổ phụ cho một session (F16 R12, AC-16-11, T-16-11): "Mở trong cửa sổ mới" (F01 R8) → cửa sổ chỉ có khung chính
// của session đó + thanh trạng thái. Cùng renderer `aidev://app`, chế độ chọn qua query `?window=session&sessionId=`;
// push đi chung hub của bridge (MỘT kết nối subscribe, NFR-03). Đóng cửa sổ phụ chỉ đóng cửa sổ đó (R17).
// Không import electron trực tiếp: tạo cửa sổ qua `createWindow` (index.ts truyền BrowserWindow đã hardening).
import { IdSchema } from '@aidev/contracts';
import { APP_ENTRY_URL } from './renderer-protocol.ts';

/** Query renderer đọc để vẽ chế độ cửa sổ phụ (apps/ui). */
export const SESSION_WINDOW_PARAM = 'window';
export const SESSION_WINDOW_VALUE = 'session';

export function sessionWindowUrl(sessionId: string): string {
  const u = new URL(APP_ENTRY_URL);
  u.searchParams.set(SESSION_WINDOW_PARAM, SESSION_WINDOW_VALUE);
  u.searchParams.set('sessionId', sessionId);
  return u.toString();
}

/** Phần BrowserWindow mà quản lý cửa sổ phụ cần. */
export interface WindowLike {
  isDestroyed(): boolean;
  isMinimized(): boolean;
  restore(): void;
  focus(): void;
  once(event: 'closed', cb: () => void): unknown;
}

export interface SessionWindows {
  /** `false` khi `sessionId` không hợp lệ (bỏ qua, không mở). Đã có cửa sổ cho session đó → đưa lên trước. */
  open(sessionId: unknown): boolean;
  count(): number;
}

export function createSessionWindows(createWindow: (url: string, sessionId: string) => WindowLike): SessionWindows {
  const open = new Map<string, WindowLike>();
  return {
    open(raw) {
      const id = IdSchema.safeParse(raw);
      if (!id.success) return false;
      const existing = open.get(id.data);
      if (existing && !existing.isDestroyed()) {
        if (existing.isMinimized()) existing.restore();
        existing.focus();
        return true;
      }
      const win = createWindow(sessionWindowUrl(id.data), id.data);
      open.set(id.data, win);
      win.once('closed', () => {
        if (open.get(id.data) === win) open.delete(id.data);
      });
      return true;
    },
    count: () => [...open.values()].filter((w) => !w.isDestroyed()).length,
  };
}
