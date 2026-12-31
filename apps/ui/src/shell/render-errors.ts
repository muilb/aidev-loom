// Lỗi lúc vẽ → log của main, và tải lại cửa sổ (T-12-72). Main cắt ngắn và che khoá trước khi ghi. Không có bridge (vite dev,
// engine giả) → không ghi, tải lại bằng trình duyệt.
import type { AidevBridge } from '../engine/transport.ts';

/** Vùng bị lỗi, ghi vào log. `window` = cả cửa sổ. */
export type RenderArea = 'window' | 'screen' | 'main' | 'sidebar' | 'dialog' | 'banner' | 'statusbar';

const bridge = (): Partial<AidevBridge['window']> | undefined => (globalThis as { aidev?: { window?: Partial<AidevBridge['window']> } }).aidev?.window;

export function reportRenderError(area: RenderArea, error: unknown, componentStack: string): void {
  const e = error instanceof Error ? error : new Error(String(error));
  bridge()?.reportRenderError?.({ area, name: e.name, message: e.message, stack: e.stack ?? '', componentStack });
}

/** Sau lỗi `window`: main thôi coi trang là hỏng. */
export const reportRenderRecovered = (): void => bridge()?.renderRecovered?.();

/** Main chặn mọi điều hướng do trang tự gọi, kể cả `location.reload()`, nên desktop phải nhờ main tải lại. */
export function reloadWindow(): void {
  const w = bridge();
  if (typeof w?.reload === 'function') w.reload();
  else globalThis.location.reload();
}
