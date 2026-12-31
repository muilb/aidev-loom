// Lỗi lúc vẽ của renderer (T-12-72): giao diện báo vùng nào hỏng, main ghi log kỹ thuật và tải lại cửa sổ khi được nhờ.
// Câu lỗi có thể chứa dữ liệu đang hiện nên phải che khoá; che trước khi cắt để không còn nửa khoá mà mẫu không nhận ra.
import { redactSecrets } from '@aidev/contracts';
import type { BrowserWindow, IpcMain, RenderProcessGoneDetails } from 'electron';
import { IPC } from '../shared/ipc.ts';
import { isTrustedSender } from './bridge.ts';
import type { Log } from './log.ts';

/** Độ dài tối đa từng trường trong log. */
const FIELDS = { area: 20, name: 100, message: 1000, stack: 4000, componentStack: 4000 } as const;

/** Mỗi lần nạp trang ghi tối đa chừng này lỗi, để một lỗi lặp lại không làm đầy log. */
export const MAX_RENDER_ERRORS = 50;

/** Vừa tự tải lại mà trong khoảng này trang lại trắng: tải lại nữa cũng vô ích, nên hỏi người dùng thay vì lặp mãi. */
export const RELOAD_AGAIN_MS = 60_000;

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
   * Trang trắng hẳn thì tự tải lại (T-12-76): cửa sổ đang mở thì ngay, đang ẩn ở khay thì lúc mở lại. Vừa tải lại mà trắng nữa thì
   * hỏi. Còn khung báo lỗi thì không tự tải lại: bản nháp vẫn còn, người dùng tự chọn.
   */
  watch<W extends Pick<BrowserWindow, 'on' | 'webContents'>>(win: W): W;
}

export interface RenderErrorDeps {
  ipcMain: Pick<IpcMain, 'on'>;
  log: Log;
  /** Cửa sổ trắng liên tiếp: hỏi người dùng có tải lại nữa không. */
  askReload(win: Pick<BrowserWindow, 'webContents'>): Promise<boolean>;
  /** App đang thoát thì trang chết là bình thường. */
  quitting(): boolean;
}

export function installRenderErrors({ ipcMain, log, askReload, quitting }: RenderErrorDeps): RenderErrors {
  const logged = new WeakMap<object, number>();
  /** Trang không còn gì để hiện: lỗi lọt qua mọi khung chặn, hoặc tiến trình giao diện đã chết. */
  const blank = new WeakSet<object>();
  /** Trang vừa trắng: cách cứu của cửa sổ chứa nó. */
  const recover = new WeakMap<object, () => void>();
  const turnBlank = (page: object): void => {
    if (blank.has(page)) return;
    blank.add(page);
    recover.get(page)?.();
  };
  ipcMain.on(IPC.renderError, (e, report: unknown) => {
    if (!isTrustedSender(e)) return log('bridge:untrusted-sender', { channel: IPC.renderError });
    const data = clean(report);
    if (!data) return log('ui:render-error-invalid', { window: e.sender.id });
    const n = (logged.get(e.sender) ?? 0) + 1;
    logged.set(e.sender, n);
    if (n <= MAX_RENDER_ERRORS) log('ui:render-error', { window: e.sender.id, ...data });
    if (data['area'] === 'blank') turnBlank(e.sender);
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
      let reloadedAt = Number.NEGATIVE_INFINITY;
      const usable = (): boolean => blank.has(page) && !page.isDestroyed() && !quitting();
      const reload = (why: string): void => {
        if (!usable()) return;
        reloadedAt = Date.now();
        log('ui:reload', { window: page.id, why });
        page.reload();
      };
      const revive = async (): Promise<void> => {
        if (hidden || !usable()) return;
        if (Date.now() - reloadedAt >= RELOAD_AGAIN_MS) return reload('blank');
        log('ui:blank-again', { window: page.id });
        if (await askReload(win).catch(() => false)) reload('asked');
      };
      // Chờ một nhịp: không tải lại ngay trong lúc Electron đang báo tiến trình chết.
      recover.set(page, () => void setImmediate(() => void revive()));
      page.on('render-process-gone', (_e, { reason, exitCode }: RenderProcessGoneDetails) => {
        log('ui:process-gone', { window: page.id, reason, exitCode });
        turnBlank(page);
      });
      page.on('did-start-navigation', (e) => {
        if (!e.isMainFrame || e.isSameDocument) return;
        blank.delete(page);
        logged.delete(page);
      });
      win.on('hide', () => void (hidden = true));
      win.on('show', () => {
        const reopened = hidden;
        hidden = false;
        if (reopened) reload('reopened');
      });
      return win;
    },
  };
}
