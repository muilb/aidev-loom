// Lỗi lúc vẽ → log của main, và tải lại cửa sổ (T-12-72). Main cắt ngắn và che khoá trước khi ghi. Không có bridge (vite dev,
// engine giả) → không ghi, tải lại bằng trình duyệt.
import { windowBridge } from '../engine/transport.ts';

/** Vùng bị lỗi, ghi vào log. `window` = cả cửa sổ, còn khung báo lỗi. */
export type RenderArea = 'window' | 'screen' | 'main' | 'sidebar' | 'dialog' | 'banner' | 'statusbar';

/** `blank`: lỗi lọt qua mọi khung chặn, trang không còn gì; main tải lại trang khi cửa sổ được mở lại từ khay. */
export function reportRenderError(area: RenderArea | 'blank', error: unknown, componentStack: string): void {
  const e = error instanceof Error ? error : new Error(String(error));
  windowBridge()?.reportRenderError?.({ area, name: e.name, message: e.message, stack: e.stack ?? '', componentStack });
}

/** Main chặn mọi điều hướng do trang tự gọi, kể cả `location.reload()`, nên desktop phải nhờ main tải lại. */
export function reloadWindow(): void {
  const w = windowBridge();
  if (typeof w?.reload === 'function') w.reload();
  else globalThis.location.reload();
}
