// Preload duy nhất (01 §6.4): `window.aidev = {call, subscribe, dialog.pickFolder, audit, window, shell}` qua contextBridge (F16 plan §2,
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

/** Từ cửa sổ phụ: đưa cửa sổ chính lên trước, rồi (nếu có `target`) cửa sổ chính nhận `onNavigate` (F16 R7/R8). */
function focusMain(target?: unknown): void {
  ipcRenderer.send(IPC.focusMain, target);
}

type NavigateListener = (target: unknown) => void;
const navigateListeners = new Set<{ cb: NavigateListener }>();
ipcRenderer.on(IPC.navigate, (_e, target: unknown) => {
  for (const entry of [...navigateListeners]) {
    try {
      entry.cb(target);
    } catch {
      // Lỗi của một listener không chặn listener khác.
    }
  }
});

/** Cửa sổ chính nghe điều hướng do main gửi (target đã được main kiểm). Trả hàm huỷ. */
function onNavigate(cb: NavigateListener): () => void {
  if (typeof cb !== 'function') throw new TypeError('onNavigate(cb)');
  const entry = { cb };
  navigateListeners.add(entry);
  return () => void navigateListeners.delete(entry);
}

/** Bridge khoá audit (01 §4, F12 R12b): main xử lý safeStorage; kết quả không chứa vật liệu khoá. */
async function auditInvoke(channel: string, ...args: unknown[]): Promise<unknown> {
  const res = (await ipcRenderer.invoke(channel, ...args)) as CallResult;
  if (res.ok) return res.output;
  throw { error: res.error };
}

const audit = Object.freeze({
  state: () => auditInvoke(IPC.auditState),
  rotateKey: () => auditInvoke(IPC.auditRotateKey),
  resetKey: (reason: string) => auditInvoke(IPC.auditResetKey, reason),
});

/** Mở URL / thư mục worktree (F01 Q4, T-01-12). Main kiểm lại đầu vào; kết quả là dữ liệu `BridgeResult<void>`, không ném. */
const shell = Object.freeze({
  openExternal: (url: string): Promise<unknown> => ipcRenderer.invoke(IPC.openExternal, url),
  openSessionFolder: (sessionId: string): Promise<unknown> => ipcRenderer.invoke(IPC.openSessionFolder, sessionId),
});

contextBridge.exposeInMainWorld(
  'aidev',
  Object.freeze({
    call,
    subscribe,
    dialog: Object.freeze({ pickFolder }),
    audit,
    window: Object.freeze({ openSession, focusMain, onNavigate }),
    shell,
  }),
);
