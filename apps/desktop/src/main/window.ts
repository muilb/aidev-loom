// Cửa sổ của app: cửa sổ chính, cửa sổ project (F16 R23), cửa sổ phụ của session (R12). Kích thước tối thiểu 720 × 480
// (F16 AC-16-09); lúc hiện và phóng to theo show-when-ready.ts (R30).
import { BrowserWindow, ipcMain } from 'electron';
import { systemArg } from '../shared/ipc.ts';
import { secureWebPreferences } from './hardening.ts';
import type { Log } from './log.ts';
import { APP_ENTRY_URL } from './renderer-protocol.ts';
import { showWhenReady } from './show-when-ready.ts';
import { markWindow } from './startup-marks.ts';
import { PLATFORM, systemName } from './system.ts';
import { MAIN_WINDOW_TITLE } from './work-windows.ts';

/** Cửa sổ làm việc (chính, project; R27): mở phóng to (R30), `width` × `height` là cỡ khi người dùng bỏ phóng to. */
const WORK_WINDOW = { width: 1280, height: 800, maximized: true } as const;
/** Cửa sổ phụ của session: nhỏ hơn, không phóng to. */
const SESSION_WINDOW = { width: 960, height: 720, maximized: false } as const;

interface AppWindow {
  url: string;
  title: string;
  width: number;
  height: number;
  maximized: boolean;
}

function createWindow(preload: string, isPackaged: boolean, w: AppWindow): BrowserWindow {
  const win = new BrowserWindow({
    width: w.width,
    height: w.height,
    minWidth: 720,
    minHeight: 480,
    show: false,
    title: w.title,
    webPreferences: { ...secureWebPreferences(preload, isPackaged), additionalArguments: [systemArg(systemName(PLATFORM))] },
  });
  // Tiêu đề do main quyết, không để <title> của trang đổi.
  win.on('page-title-updated', (ev) => ev.preventDefault());
  showWhenReady(win, w.maximized);
  void win.loadURL(w.url);
  return win;
}

export function createMainWindow(preload: string, isPackaged: boolean, log: Log): BrowserWindow {
  log('window:create');
  const win = createWindow(preload, isPackaged, { ...WORK_WINDOW, url: APP_ENTRY_URL, title: MAIN_WINDOW_TITLE });
  markWindow(win, ipcMain, log);
  win.once('ready-to-show', () => log('window:ready-to-show', {}));
  win.webContents.on('did-fail-load', (_e, code, desc) => log('window:did-fail-load', { code, desc }));
  return win;
}

function createSecondaryWindow(preload: string, isPackaged: boolean, w: AppWindow, log: Log): BrowserWindow {
  const win = createWindow(preload, isPackaged, w);
  win.webContents.on('did-fail-load', (_e, code, desc) => log('window:did-fail-load', { code, desc, secondary: true }));
  return win;
}

/** Cửa sổ phụ của một session (F16 R12): cùng hardening, cùng preload; nhỏ hơn cửa sổ chính. */
export function createSessionWindow(preload: string, isPackaged: boolean, url: string, log: Log): BrowserWindow {
  return createSecondaryWindow(preload, isPackaged, { ...SESSION_WINDOW, url, title: MAIN_WINDOW_TITLE }, log);
}

/** Cửa sổ của một project (F16 R23): cỡ như cửa sổ chính, tên project trên tiêu đề. */
export function createProjectWindow(preload: string, isPackaged: boolean, w: { url: string; title: string }, log: Log): BrowserWindow {
  return createSecondaryWindow(preload, isPackaged, { ...WORK_WINDOW, ...w }, log);
}
