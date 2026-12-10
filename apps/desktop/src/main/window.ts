// Cửa sổ chính: hiện khi renderer sẵn sàng (không nháy trắng), kích thước tối thiểu 720 × 480 (F16 AC-16-09).
import { BrowserWindow } from 'electron';
import { secureWebPreferences } from './hardening.ts';
import type { Log } from './log.ts';
import { APP_ENTRY_URL } from './renderer-protocol.ts';

export const MAIN_WINDOW_TITLE = 'aidev';

export function createMainWindow(preload: string, isPackaged: boolean, log: Log): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 720,
    minHeight: 480,
    show: false,
    title: MAIN_WINDOW_TITLE,
    webPreferences: secureWebPreferences(preload, isPackaged),
  });
  // Tiêu đề do main quyết, không để <title> của trang đổi.
  win.on('page-title-updated', (ev) => ev.preventDefault());
  win.once('ready-to-show', () => {
    log('window:ready-to-show', {});
    win.show();
  });
  win.webContents.on('did-fail-load', (_e, code, desc) => log('window:did-fail-load', { code, desc }));
  void win.loadURL(APP_ENTRY_URL);
  return win;
}

/** Cửa sổ phụ của một session (F16 R12): cùng hardening, cùng preload; nhỏ hơn cửa sổ chính. */
export function createSessionWindow(preload: string, isPackaged: boolean, url: string, log: Log): BrowserWindow {
  const win = new BrowserWindow({
    width: 960,
    height: 720,
    minWidth: 720,
    minHeight: 480,
    show: false,
    title: MAIN_WINDOW_TITLE,
    webPreferences: secureWebPreferences(preload, isPackaged),
  });
  win.on('page-title-updated', (ev) => ev.preventDefault());
  win.once('ready-to-show', () => win.show());
  win.webContents.on('did-fail-load', (_e, code, desc) => log('window:did-fail-load', { code, desc, secondary: true }));
  void win.loadURL(url);
  return win;
}
