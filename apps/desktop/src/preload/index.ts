// Preload duy nhất (01 §6.4): `window.aidev = {call, subscribe, dialog.pickFolder, audit}` qua contextBridge (F16 plan §2,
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
  if (set.size === 1) ipcRenderer.send(IPC.subscribe, topic);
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

contextBridge.exposeInMainWorld('aidev', Object.freeze({ call, subscribe, dialog: Object.freeze({ pickFolder }), audit }));
