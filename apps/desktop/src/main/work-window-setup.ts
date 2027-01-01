// Nối cửa sổ làm việc (work-windows.ts) với Electron, khay và lifecycle (F16 §4.9, T-16-40).
import { type EngineApi, redactSecrets } from '@aidev/contracts';
import { BrowserWindow, ipcMain } from 'electron';
import { IPC } from '../shared/ipc.ts';
import { type DraftCounts, installDraftCounts } from './draft-counts.ts';
import type { Log } from './log.ts';
import { installRenderErrors, type RenderErrors } from './render-errors.ts';
import type { ShellControls } from './shell-controls.ts';
import { createMainWindow, createProjectWindow } from './window.ts';
import { type WorkWindows, changedBy, createWorkWindows } from './work-windows.ts';

export interface WorkWindowSetupOptions {
  preload: string;
  isPackaged: boolean;
  engine: Pick<EngineApi, 'call'>;
  /** Khay và lifecycle; tạo sau vì chúng cần danh sách cửa sổ. */
  controls(): ShellControls;
  log: Log;
}

export interface WorkWindowSetup {
  windows: WorkWindows<BrowserWindow>;
  /** Bản nháp chưa lưu của từng cửa sổ (F12 R25, T-16-48). */
  drafts: DraftCounts;
  /** Theo dõi trang hỏng, dùng cả cho cửa sổ phụ của session. */
  renderErrors: RenderErrors;
  /** Tạo cửa sổ chính rồi mở lại các cửa sổ project đang mở lúc thoát (R25). */
  start(): void;
  /** Command qua bridge đã thành công: cập nhật cửa sổ project, báo cho các cửa sổ khác (R25). */
  commandDone(name: string, input: unknown, senderId: number): void;
}

export function setupWorkWindows(opts: WorkWindowSetupOptions): WorkWindowSetup {
  const { preload, isPackaged, log } = opts;
  const onError = (err: unknown): void =>
    log('windows:error', { message: redactSecrets(err instanceof Error ? err.message : String(err)) });
  const drafts = installDraftCounts(ipcMain, log);
  const renderErrors = installRenderErrors({
    ipcMain, log,
    askReload: (win) => opts.controls().confirmReload(BrowserWindow.fromWebContents(win.webContents)),
    quitting: () => opts.controls().lifecycle.quitting(),
  });
  const windows = createWorkWindows<BrowserWindow>({
    engine: opts.engine,
    create(url, title) {
      const win = renderErrors.watch(createProjectWindow(preload, isPackaged, { url, title }, log));
      opts.controls().attachWindow(win);
      return win;
    },
    quitting: () => opts.controls().lifecycle.quitting(),
    onLastClose: () => opts.controls().lifecycle.onMainWindowClose(),
    onRaised: () => opts.controls().dropTray(),
    drafts: (win) => drafts.of(win.webContents.id),
    projectDrafts: (win, projectId) => drafts.ofProject(win.webContents.id, projectId),
    idOf: (win) => win.webContents.id,
    confirmDiscard: (win) => opts.controls().confirmDiscard(win, drafts.of(win.webContents.id), 'close'),
    navigateChannel: IPC.navigate,
    onError,
  });
  return {
    windows,
    drafts,
    renderErrors,
    start() {
      const win = renderErrors.watch(createMainWindow(preload, isPackaged, log));
      opts.controls().attachWindow(win);
      // ✕ / Alt+F4 (R17, R27): work-windows.ts chặn khi cần, cửa sổ cuối cùng thì lifecycle quyết.
      windows.attachMain(win);
      // R19: tắt máy / đăng xuất Windows → Thoát ngay, không hỏi. Cửa sổ chính luôn còn, kể cả khi đang ẩn.
      win.on('session-end', () => opts.controls().lifecycle.onSessionEnd());
      void windows.restore().catch(onError);
    },
    commandDone(name, input, senderId) {
      windows.onCommand(name, input);
      const kind = changedBy(name, input);
      if (kind === null) return;
      for (const { webContents } of BrowserWindow.getAllWindows()) {
        if (webContents.id !== senderId && !webContents.isDestroyed()) webContents.send(IPC.changed, kind);
      }
    },
  };
}
