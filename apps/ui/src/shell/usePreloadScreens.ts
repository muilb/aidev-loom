// Tải sẵn mã các trang còn lại sau khi trang đầu đã hiện (T-16-63), để lần mở đầu của mỗi trang không phải chờ.
import { useEffect } from 'react';
import type { ScreenId } from '../screens/ids.ts';
import { getScreen, SCREENS } from '../screens/registry.ts';

/** Chờ lúc rảnh. Máy bận liên tục thì sau chừng này vẫn tải. */
const IDLE_TIMEOUT_MS = 3000;

/** Từng trang một, mỗi trang một lần rảnh, để không giành máy với việc người dùng đang làm. */
export function usePreloadScreens(first: ScreenId): void {
  useEffect(() => {
    // jsdom không có hàm này; Electron luôn có.
    if (typeof window.requestIdleCallback !== 'function') return;
    let stopped = false;
    const idle = () => new Promise((done) => window.requestIdleCallback(done, { timeout: IDLE_TIMEOUT_MS }));
    void (async () => {
      for (const { preload } of [getScreen(first), ...SCREENS.filter((s) => s.id !== first)]) {
        // Tải lỗi thì thôi: mở trang sẽ tải lại và báo như trước.
        await preload().catch(() => {});
        await idle();
        if (stopped) return;
      }
    })();
    return () => void (stopped = true);
    // Chỉ một lần cho mỗi cửa sổ; đổi trang sau đó không tải lại từ đầu.
  }, []);
}
