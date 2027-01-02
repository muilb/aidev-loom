// Mốc thời gian lúc mở app trong log của main (T-16-71): biết cửa sổ hiện chậm là do mở tiến trình, đọc file hay do phần đồ hoạ. Mỗi mốc ghi một
// lần, chỉ có tên và `t` (ms từ lúc main khởi động), không kèm dữ liệu nào. Đọc bằng `scripts/startup-times.ts`.
import type { App, BrowserWindow, IpcMain } from 'electron';
import { IPC } from '../shared/ipc.ts';
import { isTrustedSender } from './bridge.ts';
import type { Log } from './log.ts';

/** Gọi trước `ready`: tiến trình đồ hoạ có thể lên trước cửa sổ. */
export function markGpu(app: Pick<App, 'on' | 'once'>, log: Log): void {
  app.once('gpu-info-update', () => log('gpu:ready'));
  // Chết lúc nào cũng ghi, không chỉ lúc mở: Chromium tự mở lại vài lần rồi chuyển sang vẽ bằng CPU.
  app.on('child-process-gone', (_e, { type }) => void (type === 'GPU' && log('gpu:gone')));
}

/** Các mốc của cửa sổ chính; tải lại trang thì không ghi nữa. */
export function markWindow(win: Pick<BrowserWindow, 'webContents'>, ipcMain: Pick<IpcMain, 'on' | 'off'>, log: Log): void {
  const page = win.webContents;
  page.once('did-navigate', () => log('window:navigate'));
  page.once('dom-ready', () => log('window:dom-ready'));
  page.once('did-finish-load', () => log('window:loaded'));
  const rendered = (e: Electron.IpcMainEvent): void => {
    if (e.sender !== page || !isTrustedSender(e)) return;
    ipcMain.off(IPC.rendered, rendered);
    log('ui:rendered');
  };
  ipcMain.on(IPC.rendered, rendered);
}
