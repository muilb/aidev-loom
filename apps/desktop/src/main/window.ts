// Cửa sổ của app: cửa sổ chính, cửa sổ project (F16 R23), cửa sổ phụ của session (R12). Hiện khi renderer sẵn sàng (không nháy trắng), kích thước tối thiểu 720 × 480 (F16 AC-16-09).
import { BrowserWindow } from 'electron';
import { secureWebPreferences } from './hardening.ts';
import type { Log } from './log.ts';
import { APP_ENTRY_URL } from './renderer-protocol.ts';
import { MAIN_WINDOW_TITLE } from './work-windows.ts';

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

interface SecondaryWindow {
  url: string;
  title: string;
  width: number;
  height: number;
}

function createSecondaryWindow(preload: string, isPackaged: boolean, w: SecondaryWindow, log: Log): BrowserWindow {
  const win = new BrowserWindow({
    width: w.width,
    height: w.height,
    minWidth: 720,
    minHeight: 480,
    show: false,
    title: w.title,
    webPreferences: secureWebPreferences(preload, isPackaged),
  });
  win.on('page-title-updated', (ev) => ev.preventDefault());
  win.once('ready-to-show', () => win.show());
  win.webContents.on('did-fail-load', (_e, code, desc) => log('window:did-fail-load', { code, desc, secondary: true }));
  void win.loadURL(w.url);
  return win;
}

/** Cửa sổ phụ của một session (F16 R12): cùng hardening, cùng preload; nhỏ hơn cửa sổ chính. */
export function createSessionWindow(preload: string, isPackaged: boolean, url: string, log: Log): BrowserWindow {
  return createSecondaryWindow(preload, isPackaged, { url, title: MAIN_WINDOW_TITLE, width: 960, height: 720 }, log);
}

/** Cửa sổ của một project (F16 R23): cỡ như cửa sổ chính, tên project trên tiêu đề. */
export function createProjectWindow(preload: string, isPackaged: boolean, w: { url: string; title: string }, log: Log): BrowserWindow {
  return createSecondaryWindow(preload, isPackaged, { ...w, width: 1280, height: 800 }, log);
}
