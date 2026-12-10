// Điều hướng giữa cửa sổ phụ và cửa sổ chính (F16 R7/R8/R12, T-16-11) qua bridge preload `window.aidev.window`
// (#67: `focusMain(target?)`, `onNavigate(cb)`). Không có bridge (vite dev, engine giả) → `null`, khung giữ hành vi cũ.
import { useEffect, useRef } from 'react';
import { isScreenId, type ScreenId } from '../screens/ids.ts';

/** Cùng hình `NavigateTarget` của `engine/transport.ts` (#67). */
export interface NavigateTarget {
  screen: string;
  location?: string;
}

export interface WindowNavBridge {
  focusMain(target?: NavigateTarget): void;
  onNavigate(cb: (target: NavigateTarget) => void): () => void;
}

/** `location` main chấp nhận (#67); sai dạng thì cả lệnh bị bỏ qua, nên khung bỏ `location` trước khi gửi. */
const LOCATION_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function windowNavBridge(): WindowNavBridge | null {
  const w = (globalThis as { aidev?: { window?: Partial<WindowNavBridge> } }).aidev?.window;
  return w && typeof w.focusMain === 'function' && typeof w.onNavigate === 'function' ? (w as WindowNavBridge) : null;
}

/** Đích gửi sang cửa sổ chính; `location` sai dạng → chỉ mở màn. */
export function navigateTarget(screen: ScreenId, location?: string | null): NavigateTarget {
  return location && LOCATION_RE.test(location) ? { screen, location } : { screen };
}

/** Cửa sổ chính: nhận điều hướng từ cửa sổ phụ (qua main) → `navigate(screen, location)`. */
export function useMainWindowNavigation(navigate: (screen: ScreenId, objectId?: string | null) => void): void {
  const nav = useRef(navigate);
  nav.current = navigate;
  useEffect(() => {
    const bridge = windowNavBridge();
    if (!bridge) return undefined;
    return bridge.onNavigate(({ screen, location }) => {
      if (isScreenId(screen)) nav.current(screen, location);
    });
  }, []);
}
