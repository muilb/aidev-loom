// Preload duy nhất (01 §6.4): `window.aidev = {call, subscribe, dialog.pickFolder, audit, window, shell, engine}` qua contextBridge (F16 plan §2,
// README Phase 1 §8 Q7). Không lộ ipcRenderer, không import contracts: validate ở main (client của contracts) và engine.
// Push của mọi cửa sổ đi chung MỘT kết nối main ⇄ engine (NFR-03); preload chỉ gộp lượt nghe trong cửa sổ này.
import { contextBridge, ipcRenderer } from 'electron';
import { type CallResult, IPC } from '../shared/ipc.ts';

type Listener = (events: unknown[]) => void;

const listeners = new Map<string, Set<{ cb: Listener }>>();

ipcRenderer.on(IPC.push, (_e, topic: unknown, events: unknown) => {
  if (typeof topic !== 'string' || !Array.isArray(events)) return;
  for (const entry of [...(listeners.get(topic) ?? [])]) {
    try {
      entry.cb(events);
    } catch {
      // Lỗi của một listener không chặn listener khác.
    }
  }
});

async function call(name: string, input: unknown): Promise<unknown> {
  const res = (await ipcRenderer.invoke(IPC.call, name, input)) as CallResult;
  if (res.ok) return res.output;
  // Object thuần `{ error: ApiError }` qua được contextBridge; UI đọc bằng `toApiError` (apps/ui engine/transport.ts).
  throw { error: res.error };
}

function subscribe(topic: string, cb: Listener): () => void {
  if (typeof topic !== 'string' || typeof cb !== 'function') throw new TypeError('subscribe(topic, cb)');
  let set = listeners.get(topic);
  if (!set) listeners.set(topic, (set = new Set()));
  const entry = { cb };
  set.add(entry);
  // Gửi cho MỌI lượt nghe, không chỉ lượt đầu: main không đăng ký trùng, nhưng phát lại trạng thái mới nhất của `slots` /
  // `approvals` để component gắn sau cũng có số.
  ipcRenderer.send(IPC.subscribe, topic);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    set.delete(entry);
    if (set.size > 0 || listeners.get(topic) !== set) return;
    listeners.delete(topic);
    ipcRenderer.send(IPC.unsubscribe, topic);
  };
}

async function pickFolder(): Promise<string | null> {
  const res: unknown = await ipcRenderer.invoke(IPC.pickFolder);
  return typeof res === 'string' ? res : null;
}

/** "Mở trong cửa sổ mới" (F16 R12): main kiểm `sessionId`, đã có cửa sổ cho session đó thì đưa lên trước. */
function openSession(sessionId: string): void {
  if (typeof sessionId === 'string') ipcRenderer.send(IPC.openSession, sessionId);
}

/** "Mở project trong cửa sổ mới" (F16 R23): main kiểm `projectId`, đã có cửa sổ của project đó thì đưa lên trước. */
function openProject(projectId: string): void {
  if (typeof projectId === 'string') ipcRenderer.send(IPC.openProject, projectId);
}

/** Từ cửa sổ khác: đưa cửa sổ của project trong `target` (R26), không có thì cửa sổ chính lên trước, rồi (nếu có `target`) cửa sổ chính nhận `onNavigate` (F16 R7/R8). */
function focusMain(target?: unknown): void {
  ipcRenderer.send(IPC.focusMain, target);
}

/** Số bản nháp chưa lưu của cửa sổ này, kèm số theo project (F12 R25): main hỏi trước khi đóng cửa sổ hay thoát app. */
function reportDrafts(total: number, byProject: Record<string, number>): void {
  if (typeof total === 'number') ipcRenderer.send(IPC.drafts, total, byProject);
}

/** Lỗi lúc vẽ của một vùng giao diện (T-12-72): main kiểm dạng, cắt ngắn, che khoá rồi ghi log. */
const reportRenderError = (report: unknown): void => ipcRenderer.send(IPC.renderError, report);

/** Đã vẽ xong màn hình thật (T-16-71): main ghi mốc thời gian mở app. */
const reportRendered = (): void => ipcRenderer.send(IPC.rendered);

/** Tải lại trang của cửa sổ này. */
const reload = (): void => ipcRenderer.send(IPC.reload);

/** Nghe một kênh một giá trị main → renderer; trả hàm đăng ký, mỗi lượt đăng ký trả hàm huỷ. */
function channelListener(channel: string, name: string): (cb: (value: unknown) => void) => () => void {
  const entries = new Set<{ cb: (value: unknown) => void }>();
  ipcRenderer.on(channel, (_e, value: unknown) => {
    for (const entry of [...entries]) {
      try {
        entry.cb(value);
      } catch {
        // Lỗi của một listener không chặn listener khác.
      }
    }
  });
  return (cb) => {
    if (typeof cb !== 'function') throw new TypeError(`${name}(cb)`);
    const entry = { cb };
    entries.add(entry);
    return () => void entries.delete(entry);
  };
}

/** Cửa sổ chính và cửa sổ project nghe điều hướng do main gửi (target đã được main kiểm). */
const onNavigate = channelListener(IPC.navigate, 'onNavigate');
/** Cài đặt hoặc project vừa đổi ở cửa sổ khác: `'settings' | 'projects'` (F16 R25). */
const onChanged = channelListener(IPC.changed, 'onChanged');

/** Invoke một kênh bridge trả `BridgeResult`: lỗi → ném `{ error }` như `call`. */
async function bridgeInvoke(channel: string, ...args: unknown[]): Promise<unknown> {
  const res = (await ipcRenderer.invoke(channel, ...args)) as CallResult;
  if (res.ok) return res.output;
  throw { error: res.error };
}

/** Số bản nháp của project ở các cửa sổ khác (F12 R25): hộp gỡ project báo trước khi chúng mất. */
const projectDrafts = (projectId: string): Promise<unknown> => bridgeInvoke(IPC.projectDrafts, projectId);

/** Thư mục dữ liệu mà app không đặt được quyền riêng, `null` = không có gì phải báo (F16 R33). */
const dataDirNotPrivate = (): Promise<unknown> => bridgeInvoke(IPC.dataDirNotPrivate);

/** Bridge khoá audit (01 §4, F12 R12b): main xử lý safeStorage; kết quả không chứa vật liệu khoá. */
const audit = Object.freeze({
  state: () => bridgeInvoke(IPC.auditState),
  rotateKey: () => bridgeInvoke(IPC.auditRotateKey),
  resetKey: (reason: string) => bridgeInvoke(IPC.auditResetKey, reason),
});

/** Kết nối engine (01 §4, F16 R29): main đẩy `EngineConnection` cho mọi cửa sổ; UI validate bằng schema của contracts. */
const engine = Object.freeze({
  state: () => bridgeInvoke(IPC.engineStateGet),
  onState: channelListener(IPC.engineState, 'onState'),
  restart: () => bridgeInvoke(IPC.engineRestart),
});

/** Mở URL / thư mục worktree (F01 Q4, T-01-12). Main kiểm lại đầu vào; kết quả là dữ liệu `BridgeResult<void>`, không ném. */
const shell = Object.freeze({
  openExternal: (url: string): Promise<unknown> => ipcRenderer.invoke(IPC.openExternal, url),
  openSessionFolder: (sessionId: string): Promise<unknown> => ipcRenderer.invoke(IPC.openSessionFolder, sessionId),
  openLicenses: (): Promise<unknown> => ipcRenderer.invoke(IPC.openLicenses),
});

contextBridge.exposeInMainWorld(
  'aidev',
  Object.freeze({
    call,
    subscribe,
    dialog: Object.freeze({ pickFolder }),
    audit,
    window: Object.freeze({ openSession, openProject, focusMain, onNavigate, onChanged, reportDrafts, projectDrafts, dataDirNotPrivate, reportRenderError, reportRendered, reload }),
    shell,
    engine,
  }),
);
