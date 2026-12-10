// Đóng cửa sổ chính / thoát app / tắt máy (F16 R17–R19, T-16-10). Logic thuần, không import electron:
// index.ts nối với BrowserWindow, Tray, dialog, Notification.
// - R17: đóng cửa sổ chính khi còn session `running` / `queued` → thu xuống khay (mặc định, `closeAction: 'tray'`),
//   thông báo OS một lần; không còn → thoát. `closeAction: 'quit'` → đi theo R18.
// - R18 (Phase 1): còn session chạy → hộp xác nhận Thoát ngay / Huỷ ("Dừng ở ranh giới bước" từ Phase 2).
//   Thoát ngay = engine `shutdown` (engine dừng cây tiến trình, session đang chạy → `interrupted`).
// - R19: `session-end` của Windows → như Thoát ngay, KHÔNG hỏi.
import type { SessionNode, SlotsTopicEvent } from '@aidev/contracts';
import type { Log } from './log.ts';

export type CloseAction = 'tray' | 'quit';
export type QuitChoice = 'quit_now' | 'cancel';

/** Số session đang chiếm slot / chờ slot, theo push `slots` mới nhất (F16 R7). */
export interface ActiveSessions {
  running: number;
  queued: number;
}

export interface LifecycleDeps {
  /** "Khi đóng cửa sổ" (F12 R13, `settings.general.closeAction`); lỗi → `'tray'` (an toàn: không dừng session). */
  closeAction(): Promise<CloseAction>;
  /** Tiêu đề session đang chạy để liệt kê trong hộp xác nhận (best effort). */
  runningTitles(): Promise<string[]>;
  confirmQuit(active: ActiveSessions, titles: string[]): Promise<QuitChoice>;
  /** Ẩn cửa sổ chính, hiện khay; `firstTime` → thông báo OS. */
  hideToTray(active: ActiveSessions): void;
  /** Cho phép đóng mọi cửa sổ rồi `app.quit()` (before-quit dừng engine gọn). */
  quit(): void;
  log: Log;
}

export interface Lifecycle {
  /** Push `slots` (hub nội bộ của main). */
  onSlots(events: readonly SlotsTopicEvent[]): void;
  active(): ActiveSessions;
  /** `close` của cửa sổ chính: trả `true` = để đóng (đang thoát), `false` = đã chặn (preventDefault) và tự xử lý. */
  onMainWindowClose(): boolean;
  /** Menu khay › Thoát, hoặc R17 với `closeAction: 'quit'`. */
  requestQuit(): Promise<void>;
  /** R19: tắt máy / đăng xuất. */
  onSessionEnd(): void;
  /** Đã bắt đầu thoát (mọi `close` tiếp theo được phép). */
  quitting(): boolean;
  /** `before-quit` từ nguồn khác (vd. OS): từ đây cho đóng mọi cửa sổ. */
  markQuitting(): void;
}

export function createLifecycle(deps: LifecycleDeps): Lifecycle {
  let active: ActiveSessions = { running: 0, queued: 0 };
  let isQuitting = false;
  let deciding: Promise<void> | null = null;
  const busy = (): boolean => active.running + active.queued > 0;

  function quitNow(reason: string): void {
    if (isQuitting) return;
    isQuitting = true;
    deps.log('lifecycle:quit', { reason, ...active });
    deps.quit();
  }

  async function requestQuit(): Promise<void> {
    if (isQuitting) return;
    if (!busy()) return quitNow('idle');
    const titles = await deps.runningTitles().catch(() => [] as string[]);
    const choice = await deps.confirmQuit(active, titles);
    deps.log('lifecycle:confirm', { choice, ...active });
    if (choice === 'quit_now') quitNow('quit_now');
  }

  async function decideClose(): Promise<void> {
    if (!busy()) return quitNow('window_closed_idle');
    const action = await deps.closeAction().catch(() => 'tray' as const);
    if (action === 'quit') return requestQuit();
    deps.log('lifecycle:tray', { ...active });
    deps.hideToTray(active);
  }

  return {
    onSlots(events) {
      const last = events[events.length - 1];
      if (last) active = { running: last.running, queued: last.queued };
    },
    active: () => active,
    onMainWindowClose() {
      if (isQuitting) return true;
      deciding ??= decideClose()
        .catch((err: unknown) => deps.log('lifecycle:error', { message: err instanceof Error ? err.message : String(err) }))
        .finally(() => (deciding = null));
      return false;
    },
    requestQuit,
    onSessionEnd() {
      quitNow('session_end');
    },
    markQuitting() {
      isQuitting = true;
    },
    quitting: () => isQuitting,
  };
}

/** Tổ hợp phím của contracts/shortcuts.ts → sendInputEvent. */
export function keyEventsFor(combo: string): { keyCode: string; modifiers: ('control' | 'shift' | 'alt')[] } {
  const parts = combo.split('+');
  const keyCode = parts[parts.length - 1] ?? '';
  const modifiers = parts.slice(0, -1).map((p) => ({ Ctrl: 'control', Shift: 'shift', Alt: 'alt' })[p] as 'control' | 'shift' | 'alt');
  return { keyCode, modifiers };
}

/** Tiêu đề các session gốc trong `session.tree` (lọc `running`). */
export function titlesOf(tree: { loose: { roots: SessionNode[] }; projects: { roots: SessionNode[] }[] }): string[] {
  return [...tree.loose.roots, ...tree.projects.flatMap((p) => p.roots)].map((n) => n.title);
}
