// Số bản nháp chưa lưu của từng cửa sổ (F12 R25, F16 R18; T-16-48). Renderer đẩy số mỗi khi đổi, main giữ sẵn, nên lúc đóng
// cửa sổ hay thoát app main hỏi được ngay, không phải chờ renderer trả lời. Kèm số theo project để hộp gỡ project ở cửa sổ khác
// báo trước (T-12-57). Chỉ có id project và số, không có nội dung bản nháp.
import { IdSchema } from '@aidev/contracts';
import type { IpcMain, WebContents } from 'electron';
import { IPC } from '../shared/ipc.ts';
import { isTrustedSender } from './bridge.ts';
import type { Log } from './log.ts';

export interface DraftCounts {
  /** Bản nháp của một cửa sổ (webContents id). */
  of(id: number): number;
  /** Phần của một project trong số đó. */
  ofProject(id: number, projectId: string): number;
  /** Bản nháp của mọi cửa sổ, kể cả cửa sổ đang ẩn. */
  total(): number;
}

type SenderLike = Pick<WebContents, 'id' | 'once' | 'on'>;

interface WindowDrafts {
  total: number;
  projects: ReadonlyMap<string, number>;
}

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

/** Tin của renderer: tổng và số theo project; `null` = sai dạng, kể cả khi các project cộng lại quá tổng. */
function parseDrafts(total: unknown, byProject: unknown): WindowDrafts | null {
  if (!isCount(total) || typeof byProject !== 'object' || byProject === null || Array.isArray(byProject)) return null;
  const projects = new Map<string, number>();
  let sum = 0;
  for (const [id, n] of Object.entries(byProject)) {
    if (!IdSchema.safeParse(id).success || !isCount(n) || (sum += n) > total) return null;
    projects.set(id, n);
  }
  return { total, projects };
}

export function installDraftCounts(ipcMain: Pick<IpcMain, 'on'>, log: Log): DraftCounts {
  const counts = new Map<number, WindowDrafts>();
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

  ipcMain.on(IPC.drafts, (e, total: unknown, byProject: unknown) => {
    const drafts = isTrustedSender(e) ? parseDrafts(total, byProject) : null;
    if (!drafts) return log('bridge:untrusted-sender', { channel: IPC.drafts });
    watch(e.sender);
    counts.set(e.sender.id, drafts);
  });
  return {
    of: (id) => counts.get(id)?.total ?? 0,
    ofProject: (id, projectId) => counts.get(id)?.projects.get(projectId) ?? 0,
    total: () => [...counts.values()].reduce((sum, w) => sum + w.total, 0),
  };
}
