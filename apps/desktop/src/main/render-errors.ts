// Lỗi lúc vẽ của renderer (T-12-72): giao diện báo vùng nào hỏng, main ghi log kỹ thuật và tải lại cửa sổ khi được nhờ.
// Câu lỗi có thể chứa dữ liệu đang hiện nên phải che khoá; che trước khi cắt để không còn nửa khoá mà mẫu không nhận ra.
import { redactSecrets } from '@aidev/contracts';
import type { IpcMain } from 'electron';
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

export function installRenderErrors(ipcMain: Pick<IpcMain, 'on'>, log: Log): void {
  const logged = new WeakMap<object, number>();
  ipcMain.on(IPC.renderError, (e, report: unknown) => {
    const data = isTrustedSender(e) ? clean(report) : null;
    if (!data) return log('bridge:untrusted-sender', { channel: IPC.renderError });
    const n = (logged.get(e.sender) ?? 0) + 1;
    logged.set(e.sender, n);
    if (n <= MAX_RENDER_ERRORS) log('ui:render-error', { window: e.sender.id, ...data });
  });
  ipcMain.on(IPC.reload, (e) => {
    if (!isTrustedSender(e)) return log('bridge:untrusted-sender', { channel: IPC.reload });
    log('ui:reload', { window: e.sender.id });
    e.sender.reload();
  });
}
