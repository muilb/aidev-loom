// Main nối renderer ⇄ engine (T-16-02, F16 plan §2, 01 §4): `call` chuyển nguyên cho client của contracts (validate
// input / output), `subscribe` gộp theo topic cho MỌI cửa sổ trên MỘT kết nối engine (NFR-03): engine chỉ thấy một
// lượt đăng ký mỗi topic, main phát lại đợt push cho từng cửa sổ đang nghe. Không import electron (test bằng giả lập).
import type { IpcMain, IpcMainEvent, IpcMainInvokeEvent, WebContents } from 'electron';
import {
  type ApiError, type ApiName, type EngineApi, type Topic, ApiFailure, ApiErrorSchema, TopicSchema, apiError,
  redactSecrets,
} from '@aidev/contracts';
import { type BridgeResult, type CallResult, IPC } from '../shared/ipc.ts';
import type { AuditKeys } from './audit.ts';
import type { Log } from './log.ts';
import { isAppUrl } from './renderer-protocol.ts';
import type { ShellBridge } from './shell-open.ts';

/** Nơi nhận push của một cửa sổ (webContents). */
export interface PushSink {
  readonly id: number;
  send(topic: Topic, events: unknown[]): void;
}

export interface HubStats {
  /** Số topic main đang nghe trên kết nối engine (mỗi topic một lần, bất kể bao nhiêu cửa sổ). */
  engineTopics: number;
  /** Số cặp (cửa sổ, topic). */
  windowSubscriptions: number;
}

export interface SubscriptionHub {
  add(sink: PushSink, topic: Topic): void;
  remove(sinkId: number, topic: Topic): void;
  removeAll(sinkId: number): void;
  stats(): HubStats;
}

export function createSubscriptionHub(engine: Pick<EngineApi, 'subscribe'>, onError: (err: unknown) => void = () => {}): SubscriptionHub {
  const topics = new Map<Topic, { off: () => void; sinks: Map<number, PushSink> }>();

  function drop(topic: Topic, sinkId: number): void {
    const entry = topics.get(topic);
    if (!entry?.sinks.delete(sinkId) || entry.sinks.size > 0) return;
    topics.delete(topic);
    entry.off();
  }

  return {
    add(sink, topic) {
      let entry = topics.get(topic);
      if (!entry) {
        const sinks = new Map<number, PushSink>();
        const off = engine.subscribe(topic, (events) => {
          for (const s of [...sinks.values()]) {
            try {
              s.send(topic, events);
            } catch (err) {
              onError(err);
            }
          }
        });
        topics.set(topic, (entry = { off, sinks }));
      }
      entry.sinks.set(sink.id, sink);
    },
    remove: (sinkId, topic) => drop(topic, sinkId),
    removeAll(sinkId) {
      for (const topic of [...topics.keys()]) drop(topic, sinkId);
    },
    stats() {
      let windowSubscriptions = 0;
      for (const e of topics.values()) windowSubscriptions += e.sinks.size;
      return { engineTopics: topics.size, windowSubscriptions };
    },
  };
}

/** Lỗi gửi qua IPC: `ApiError` của engine / client giữ nguyên; lỗi khác → `internal` (message đã che secret). */
export function toWireError(err: unknown): ApiError {
  if (err instanceof ApiFailure) return err.error;
  const parsed = ApiErrorSchema.safeParse((err as { error?: unknown } | null)?.error);
  if (parsed.success) return parsed.data;
  const message = redactSecrets(err instanceof Error ? err.message : String(err)).slice(0, 4000);
  return apiError('internal', message, { reason: 'bridge_error' });
}

export async function handleCall(engine: Pick<EngineApi, 'call'>, name: unknown, input: unknown): Promise<CallResult> {
  if (typeof name !== 'string' || name.length === 0 || name.length > 200) {
    return { ok: false, error: apiError('invalid_input', 'Tên API không hợp lệ', { reason: 'api_name' }) };
  }
  try {
    // Tên lạ / input sai schema: client của contracts trả `not_found` / `invalid_input` trước khi gửi engine.
    return { ok: true, output: await engine.call(name as ApiName, input as never) };
  } catch (err) {
    return { ok: false, error: toWireError(err) };
  }
}

/** IPC sender chỉ hợp lệ khi là frame của renderer app (`aidev://app/…`). */
export function isTrustedSender(e: Pick<IpcMainEvent | IpcMainInvokeEvent, 'senderFrame'>): boolean {
  const url = e.senderFrame?.url;
  return typeof url === 'string' && isAppUrl(url);
}

export interface BridgeOptions {
  ipcMain: Pick<IpcMain, 'handle' | 'on'>;
  engine: Pick<EngineApi, 'call' | 'subscribe'>;
  pickFolder(sender: WebContents): Promise<string | null>;
  /** Cửa sổ phụ của session (F16 R12); `false` = id không hợp lệ. */
  openSession(sessionId: unknown): boolean;
  /** Đưa cửa sổ chính lên trước + điều hướng (focus-main.ts); `false` = target sai dạng. */
  focusMain(target: unknown): boolean;
  /** Bridge khoá audit (01 §4, T-16-12). */
  audit: Pick<AuditKeys, 'state' | 'rotateKey' | 'resetKey'>;
  /** Mở URL `https:` / thư mục worktree (F01 Q4, T-01-12). */
  shell: ShellBridge;
  log: Log;
}

/** Chạy một thao tác bridge, lỗi → dữ liệu `{ok:false, error}` như `call`. */
export async function handleBridge<T>(fn: () => T | Promise<T>): Promise<BridgeResult<T>> {
  try {
    return { ok: true, output: await fn() };
  } catch (err) {
    return { ok: false, error: toWireError(err) };
  }
}

type SenderLike = Pick<WebContents, 'id' | 'send' | 'isDestroyed' | 'once' | 'on'>;

export function installBridge(opts: BridgeOptions): SubscriptionHub {
  const hub = createSubscriptionHub(opts.engine, (err) =>
    opts.log('bridge:push-error', { message: redactSecrets(err instanceof Error ? err.message : String(err)) }));
  const known = new Set<number>();

  function sinkOf(sender: SenderLike): PushSink {
    if (!known.has(sender.id)) {
      known.add(sender.id);
      const forget = (): void => {
        known.delete(sender.id);
        hub.removeAll(sender.id);
      };
      sender.once('destroyed', forget);
      // Tải lại trang: preload mới không còn listener cũ → bỏ đăng ký của trang cũ.
      sender.on('did-start-navigation', (e) => {
        if (e.isMainFrame && !e.isSameDocument) hub.removeAll(sender.id);
      });
    }
    return { id: sender.id, send: (topic, events) => void (sender.isDestroyed() || sender.send(IPC.push, topic, events)) };
  }

  function rejected(channel: string): void {
    opts.log('bridge:untrusted-sender', { channel });
  }

  opts.ipcMain.handle(IPC.call, (e, name: unknown, input: unknown) => {
    if (!isTrustedSender(e)) {
      rejected(IPC.call);
      return { ok: false, error: apiError('unsupported', 'Sender không hợp lệ', { reason: 'untrusted_sender' }) } satisfies CallResult;
    }
    return handleCall(opts.engine, name, input);
  });
  opts.ipcMain.on(IPC.subscribe, (e, raw: unknown) => {
    const topic = TopicSchema.safeParse(raw);
    if (!isTrustedSender(e) || !topic.success) return rejected(IPC.subscribe);
    hub.add(sinkOf(e.sender), topic.data);
  });
  opts.ipcMain.on(IPC.unsubscribe, (e, raw: unknown) => {
    const topic = TopicSchema.safeParse(raw);
    if (!isTrustedSender(e) || !topic.success) return rejected(IPC.unsubscribe);
    hub.remove(e.sender.id, topic.data);
  });
  opts.ipcMain.handle(IPC.pickFolder, (e) => {
    if (!isTrustedSender(e)) {
      rejected(IPC.pickFolder);
      return null;
    }
    return opts.pickFolder(e.sender);
  });
  opts.ipcMain.on(IPC.openSession, (e, sessionId: unknown) => {
    if (!isTrustedSender(e) || !opts.openSession(sessionId)) rejected(IPC.openSession);
  });
  opts.ipcMain.on(IPC.focusMain, (e, target: unknown) => {
    if (!isTrustedSender(e) || !opts.focusMain(target)) rejected(IPC.focusMain);
  });
  const untrusted = (channel: string): BridgeResult<never> => {
    rejected(channel);
    return { ok: false, error: apiError('unsupported', 'Sender không hợp lệ', { reason: 'untrusted_sender' }) };
  };
  opts.ipcMain.handle(IPC.auditState, (e) =>
    isTrustedSender(e) ? handleBridge(() => opts.audit.state()) : untrusted(IPC.auditState));
  opts.ipcMain.handle(IPC.auditRotateKey, (e) =>
    isTrustedSender(e) ? handleBridge(() => opts.audit.rotateKey()) : untrusted(IPC.auditRotateKey));
  opts.ipcMain.handle(IPC.auditResetKey, (e, reason: unknown) =>
    isTrustedSender(e) ? handleBridge(() => opts.audit.resetKey(reason)) : untrusted(IPC.auditResetKey));
  opts.ipcMain.handle(IPC.openExternal, (e, url: unknown) =>
    isTrustedSender(e) ? handleBridge(() => opts.shell.openExternal(url)) : untrusted(IPC.openExternal));
  opts.ipcMain.handle(IPC.openSessionFolder, (e, sessionId: unknown) =>
    isTrustedSender(e) ? handleBridge(() => opts.shell.openSessionFolder(sessionId)) : untrusted(IPC.openSessionFolder));
  return hub;
}
