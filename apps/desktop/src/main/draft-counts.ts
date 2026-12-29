// Số bản nháp chưa lưu của từng cửa sổ (F12 R25, F16 R18; T-16-48). Renderer đẩy số mỗi khi đổi, main giữ sẵn, nên lúc đóng
// cửa sổ hay thoát app main hỏi được ngay, không phải chờ renderer trả lời. Chỉ có số, không có nội dung bản nháp.
import type { IpcMain, WebContents } from 'electron';
import { IPC } from '../shared/ipc.ts';
import { isTrustedSender } from './bridge.ts';
import type { Log } from './log.ts';

export interface DraftCounts {
  /** Bản nháp của một cửa sổ (webContents id). */
  of(id: number): number;
  /** Bản nháp của mọi cửa sổ, kể cả cửa sổ đang ẩn. */
  total(): number;
}

type SenderLike = Pick<WebContents, 'id' | 'once' | 'on'>;

export function installDraftCounts(ipcMain: Pick<IpcMain, 'on'>, log: Log): DraftCounts {
  const counts = new Map<number, number>();
  const known = new Set<number>();

  /** Bản nháp chỉ ở bộ nhớ của trang: cửa sổ đóng, trang tải lại hay renderer chết là hết. */
  function watch(sender: SenderLike): void {
    if (known.has(sender.id)) return;
    const { id } = sender;
    known.add(id);
    const gone = (): void => void counts.delete(id);
    sender.once('destroyed', () => (gone(), known.delete(id)));
    sender.on('render-process-gone', gone);
    sender.on('did-start-navigation', (e) => {
      if (e.isMainFrame && !e.isSameDocument) gone();
    });
  }

  ipcMain.on(IPC.drafts, (e, count: unknown) => {
    if (!isTrustedSender(e) || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
      return log('bridge:untrusted-sender', { channel: IPC.drafts });
    }
    watch(e.sender);
    counts.set(e.sender.id, count);
  });
  return {
    of: (id) => counts.get(id) ?? 0,
    total: () => [...counts.values()].reduce((a, b) => a + b, 0),
  };
}
