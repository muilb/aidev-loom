// Hộp thoại gốc của "Thoát hẳn" (F16 R18, T-16-25): hộp xác nhận 3 nút, hộp chờ hết bước, hộp bản nháp (F12 R25, T-16-48).
// Quyết định nằm ở
// lifecycle.ts; file này chỉ vẽ. Nút mặc định (Enter) và nút của Esc / ✕ luôn là lựa chọn không làm dừng session.
import { type BrowserWindow, dialog } from 'electron';
import type { ActiveSessions, QuitChoice } from './lifecycle.ts';
import type { MainStrings } from './strings.ts';

const MAX_TITLES = 10;
const CHOICES: readonly QuitChoice[] = ['pause_then_quit', 'quit_now', 'cancel'];

async function show(win: BrowserWindow | null, box: Electron.MessageBoxOptions): Promise<number> {
  const res = win && !win.isDestroyed() && win.isVisible() ? await dialog.showMessageBox(win, box) : await dialog.showMessageBox(box);
  return res.response;
}

export async function askQuit(win: BrowserWindow | null, strings: MainStrings, active: ActiveSessions, titles: string[]): Promise<QuitChoice> {
  const shown = titles.slice(0, MAX_TITLES);
  const response = await show(win, {
    type: 'warning',
    title: strings.quitTitle,
    message: strings.quitMessage(active.running + active.queued),
    detail: strings.quitDetail(shown, titles.length - shown.length),
    buttons: [strings.quitPause, strings.quitNow, strings.cancel],
    defaultId: 2,
    cancelId: 2,
    noLink: true,
  });
  return CHOICES[response] ?? 'cancel';
}

/** Bản nháp sắp mất vì thoát app hoặc đóng hẳn một cửa sổ; `true` = "Bỏ thay đổi". */
export async function askDiscard(win: BrowserWindow | null, strings: MainStrings, count: number, why: 'quit' | 'close'): Promise<boolean> {
  const response = await show(win, {
    type: 'warning',
    title: why === 'quit' ? strings.quitTitle : strings.draftsCloseTitle,
    message: strings.draftsMessage(count),
    detail: strings.draftsDetail,
    buttons: [strings.draftsDiscard, strings.draftsStay],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  return response === 0;
}

/** Cửa sổ vừa tự tải lại mà lại trắng (T-12-76); trang không vẽ được gì nên phải hỏi bằng hộp gốc. `true` = tải lại nữa. */
export async function askReload(win: BrowserWindow | null, strings: MainStrings): Promise<boolean> {
  const response = await show(win, {
    type: 'error',
    title: strings.blankTitle,
    message: strings.blankMessage,
    detail: strings.blankDetail,
    buttons: [strings.blankReload, strings.blankLater],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  return response === 0;
}

/** Hộp gốc không cập nhật được số: hiện N lúc mở, tự đóng qua `signal` khi hết bước (F16 plan §10 câu 4). */
export async function showWaiting(win: BrowserWindow | null, strings: MainStrings, steps: number, signal: AbortSignal): Promise<'quit_now' | 'closed'> {
  const response = await show(win, {
    type: 'info',
    title: strings.quitTitle,
    message: strings.quitWaiting(steps),
    detail: strings.quitWaitingDetail,
    buttons: [strings.quitNow, strings.quitWaitingHide],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
    signal,
  });
  return response === 0 && !signal.aborted ? 'quit_now' : 'closed';
}
