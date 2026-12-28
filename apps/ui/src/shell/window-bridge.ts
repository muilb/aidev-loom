// Điều hướng giữa các cửa sổ (F16 R7/R8/R12, T-16-11; cửa sổ project §4.9, T-16-41) qua bridge preload `window.aidev.window`
// (#67: `focusMain(target?)`, `onNavigate(cb)`). Không có bridge (vite dev, engine giả) → `null`, khung giữ hành vi cũ.
import { useEffect, useRef, useState } from 'react';
import type { AidevBridge, NavigateTarget } from '../engine/transport.ts';
import { isScreenId, type ScreenId } from '../screens/ids.ts';
import type { ScreenTarget, ShellApi } from './context.tsx';
import type { DraftStore } from './drafts.ts';

export type WindowNavBridge = Pick<AidevBridge['window'], 'focusMain' | 'onNavigate'>;

/** `location` main chấp nhận (#67); sai dạng thì cả lệnh bị bỏ qua, nên khung bỏ `location` trước khi gửi. */
const LOCATION_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function windowNavBridge(): WindowNavBridge | null {
  // Bridge thiếu phần `window` (bản preload cũ, stub test) → coi như không có.
  const w = (globalThis as { aidev?: { window?: Partial<WindowNavBridge> } }).aidev?.window;
  return w && typeof w.focusMain === 'function' && typeof w.onNavigate === 'function' ? (w as WindowNavBridge) : null;
}

/** "Mở project trong cửa sổ mới" (R23): chỉ ở cửa sổ chính và khi desktop hỗ trợ; `undefined` → nơi gọi ẩn mục. */
export function openProjectWindowFn({ windowKind }: Pick<ShellApi, 'windowKind'>): ((projectId: string) => void) | undefined {
  const w = (globalThis as { aidev?: { window?: Partial<AidevBridge['window']> } }).aidev?.window;
  return windowKind === 'main' && typeof w?.openProject === 'function' ? (id) => w.openProject?.(id) : undefined;
}

/** Báo main số bản nháp của cửa sổ này mỗi khi số đổi (F12 R25, F16 R18); không có bridge → không làm gì. */
export function useReportDrafts(store: DraftStore): void {
  useEffect(() => {
    const w = (globalThis as { aidev?: { window?: Partial<AidevBridge['window']> } }).aidev?.window;
    if (typeof w?.reportDrafts !== 'function') return undefined;
    let sent = -1;
    const send = (): void => {
      const count = store.count('');
      if (count !== sent) w.reportDrafts?.((sent = count));
    };
    send();
    return store.subscribe(send);
  }, [store]);
}

/**
 * Cửa sổ riêng của project còn bản nháp (F12 R25). Hỏi main khi `enabled` và mỗi lần cửa sổ này được focus lại, vì người dùng có
 * thể qua cửa sổ kia sửa hoặc lưu. Ở chính cửa sổ của project thì không hỏi: kho bản nháp tại chỗ đã biết.
 */
export function useOwnWindowDrafts(projectId: string, { enabled, windowKind }: { enabled: boolean; windowKind: ShellApi['windowKind'] }): boolean {
  const [found, setFound] = useState(false);
  const active = enabled && windowKind !== 'project';
  useEffect(() => {
    const w = (globalThis as { aidev?: { window?: Partial<AidevBridge['window']> } }).aidev?.window;
    if (!active || typeof w?.projectDrafts !== 'function') return undefined;
    let alive = true;
    const read = (): void => void w.projectDrafts?.(projectId).then((n) => alive && setFound(n > 0), () => undefined);
    read();
    window.addEventListener('focus', read);
    return () => {
      alive = false;
      window.removeEventListener('focus', read);
      setFound(false);
    };
  }, [projectId, active]);
  return found;
}

const valid = (v: string | null | undefined): v is string => typeof v === 'string' && LOCATION_RE.test(v);

/**
 * Đích gửi sang cửa sổ khác; `location` sai dạng → chỉ mở màn. Đích thẻ / project sai dạng, đích `event` (main chưa nhận)
 * thì bỏ riêng phần đó (main từ chối cả lệnh nếu có phần sai). `projectId`: project có cửa sổ riêng đang mở thì main dùng cửa sổ đó (R26).
 */
export function navigateTarget(
  screen: ScreenId, location?: string | null, target?: ScreenTarget, projectId?: string | null,
): NavigateTarget {
  const out: NavigateTarget = { screen };
  if (valid(location)) {
    out.location = location;
    if (target && target.kind !== 'event' && valid(target.id)) out.target = { kind: target.kind, id: target.id };
  }
  if (valid(projectId)) out.projectId = projectId;
  return out;
}

/** Điều hướng cửa sổ nhận được: màn đã kiểm là màn có thật. */
export interface MainWindowNavigation {
  screen: ScreenId;
  location?: string;
  target?: ScreenTarget;
  projectId?: string;
}

/** Cửa sổ chính, cửa sổ project: nhận điều hướng từ cửa sổ khác hoặc thông báo OS (qua main) → `open`; màn lạ bị bỏ qua. */
export function useMainWindowNavigation(open: (nav: MainWindowNavigation) => void): void {
  const ref = useRef(open);
  ref.current = open;
  useEffect(() => {
    const bridge = windowNavBridge();
    if (!bridge) return undefined;
    return bridge.onNavigate(({ screen, ...rest }) => {
      if (isScreenId(screen)) ref.current({ screen, ...rest });
    });
  }, []);
}
