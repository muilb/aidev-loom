// Lỗi lúc vẽ của renderer (T-12-72): giao diện báo vùng nào hỏng, main ghi log kỹ thuật và tải lại cửa sổ khi được nhờ.
// Câu lỗi có thể chứa dữ liệu đang hiện nên phải che khoá; che trước khi cắt để không còn nửa khoá mà mẫu không nhận ra.
import { redactSecrets } from '@aidev/contracts';
import type { BrowserWindow, IpcMain, RenderProcessGoneDetails } from 'electron';
import { IPC } from '../shared/ipc.ts';
import { isTrustedSender } from './bridge.ts';
import type { Log } from './log.ts';

/** Độ dài tối đa từng trường trong log. */
const FIELDS = { area: 20, name: 100, message: 1000, stack: 4000, componentStack: 4000 } as const;

/** Mỗi cửa sổ ghi tối đa chừng này lỗi, để một lỗi lặp lại không làm đầy log. */
export const MAX_RENDER_ERRORS = 50;

/** Chặn chuỗi quá dài trước khi quét mẫu khoá. */
const MAX_SCAN = 20_000;

function clean(report: unknown): Record<string, string> | null {
  if (typeof report !== 'object' || report === null) return null;
  const out: Record<string, string> = {};
  for (const [field, max] of Object.entries(FIELDS)) {
    const value = (report as Record<string, unknown>)[field];
    if (typeof value !== 'string') return null;
    out[field] = redactSecrets(value.slice(0, MAX_SCAN)).slice(0, max);
  }
  return out;
}

export interface RenderErrors {
  /**
   * Cửa sổ thu được xuống khay: đóng rồi mở lại mà trang đã hỏng thì tải lại, vì ẩn cửa sổ không dựng lại trang. Ghi log khi
   * tiến trình giao diện chết.
   */
  watch(win: Pick<BrowserWindow, 'on' | 'webContents'>): void;
}

export function installRenderErrors(ipcMain: Pick<IpcMain, 'on'>, log: Log): RenderErrors {
  const logged = new WeakMap<object, number>();
  /** Trang đang hỏng cả cửa sổ. */
  const broken = new WeakSet<object>();
  ipcMain.on(IPC.renderError, (e, report: unknown) => {
    const data = isTrustedSender(e) ? clean(report) : null;
    if (!data) return log('bridge:untrusted-sender', { channel: IPC.renderError });
    if (data['area'] === 'window') broken.add(e.sender);
    const n = (logged.get(e.sender) ?? 0) + 1;
    logged.set(e.sender, n);
    if (n <= MAX_RENDER_ERRORS) log('ui:render-error', { window: e.sender.id, ...data });
  });
  ipcMain.on(IPC.renderRecovered, (e) => {
    if (isTrustedSender(e)) broken.delete(e.sender);
  });
  ipcMain.on(IPC.reload, (e) => {
    if (!isTrustedSender(e)) return log('bridge:untrusted-sender', { channel: IPC.reload });
    log('ui:reload', { window: e.sender.id });
    e.sender.reload();
  });
  return {
    watch(win) {
      const page = win.webContents;
      let hidden = false;
      page.on('render-process-gone', (_e, { reason, exitCode }: RenderProcessGoneDetails) => {
        broken.add(page);
        log('ui:process-gone', { window: page.id, reason, exitCode });
      });
      page.on('did-start-navigation', (e) => {
        if (e.isMainFrame && !e.isSameDocument) broken.delete(page);
      });
      win.on('hide', () => void (hidden = true));
      win.on('show', () => {
        const reopened = hidden;
        hidden = false;
        if (!reopened || !broken.has(page) || page.isDestroyed()) return;
        log('ui:reload', { window: page.id, reopened: true });
        page.reload();
      });
    },
  };
}
