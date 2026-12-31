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
import type { EngineLink } from './engine-link.ts';
import type { EngineSupervisor } from './engine-supervisor.ts';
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
  /** Nghe một topic; gọi lại với cùng cửa sổ không đăng ký thêm. Topic trạng thái: nhận ngay bản mới nhất, mỗi lần gọi. */
  add(sink: PushSink, topic: Topic): void;
  remove(sinkId: number, topic: Topic): void;
  removeAll(sinkId: number): void;
  stats(): HubStats;
}

/**
 * Topic mà mỗi event là TOÀN BỘ trạng thái hiện tại. Engine chỉ đẩy trạng thái đầu một lần cho mỗi kết nối (02 §11,
 * engine-host `snapshots.ts`), mà cả app chung một kết nối → hub giữ event mới nhất và phát lại cho lượt đăng ký tới sau.
 * Topic dạng dòng sự kiện (`sessions`, `session:<id>`, `audit`) không có ở đây: phát lại là nhân đôi event.
 */
const STATE_TOPICS: ReadonlySet<Topic> = new Set<Topic>(['slots', 'approvals']);

/** `isLive`: engine đã dừng thì trạng thái đang giữ là của engine cũ → không phát lại. */
export function createSubscriptionHub(
  engine: Pick<EngineApi, 'subscribe'>,
  onError: (err: unknown) => void = () => {},
  isLive: () => boolean = () => true,
): SubscriptionHub {
  const topics = new Map<Topic, { off: () => void; sinks: Map<number, PushSink>; latest: unknown[] }>();

  function send(sink: PushSink, topic: Topic, events: unknown[]): void {
    try {
      sink.send(topic, events);
    } catch (err) {
      onError(err);
    }
  }

  function drop(topic: Topic, sinkId: number): void {
    const entry = topics.get(topic);
    if (!entry?.sinks.delete(sinkId) || entry.sinks.size > 0) return;
    // Thôi nghe topic trạng thái là mất bản mới nhất, engine không gửi lại → giữ. Không tốn gì: engine luôn đẩy các topic này.
    if (STATE_TOPICS.has(topic)) return;
    topics.delete(topic);
    entry.off();
  }

  return {
    add(sink, topic) {
      let entry = topics.get(topic);
      if (!entry) {
        const created = { off: () => {}, sinks: new Map<number, PushSink>(), latest: [] as unknown[] };
        created.off = engine.subscribe(topic, (events) => {
          if (STATE_TOPICS.has(topic)) created.latest = events.slice(-1);
          for (const s of [...created.sinks.values()]) send(s, topic, events);
        });
        topics.set(topic, (entry = created));
      }
      entry.sinks.set(sink.id, sink);
      if (entry.latest.length > 0 && isLive()) send(sink, topic, entry.latest);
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
  engine: Pick<EngineLink, 'call' | 'subscribe' | 'state'>;
  pickFolder(sender: WebContents): Promise<string | null>;
  /** Cửa sổ phụ của session (F16 R12); `false` = id không hợp lệ. */
  openSession(sessionId: unknown): boolean;
  /** Cửa sổ của project (F16 R23); `false` = id không hợp lệ. */
  openProject(projectId: unknown): boolean;
  /** Số bản nháp của project ở các cửa sổ khác cửa sổ đang hỏi (F12 R25, T-12-57). */
  projectDrafts(projectId: unknown, senderId: number): number;
  /** Đưa cửa sổ của project trong target, không có thì cửa sổ chính, lên trước + điều hướng (R26); `false` = target sai dạng. */
  focusMain(target: unknown): boolean;
  /** Lệnh engine của một cửa sổ vừa thành công (R25, R28). */
  onCommand(name: string, input: unknown, senderId: number): void;
  /** Bridge khoá audit (01 §4, T-16-12). */
  audit: Pick<AuditKeys, 'state' | 'rotateKey' | 'resetKey'>;
  /** Mở URL `https:` / thư mục worktree (F01 Q4, T-01-12). */
  shell: ShellBridge;
  /** Bridge kết nối engine (01 §4, F16 R29): trạng thái, "Thử lại". */
  connection: Pick<EngineSupervisor, 'connection' | 'onConnection' | 'restart'>;
  /** Gửi một kênh main → renderer cho MỌI cửa sổ (chính, project, cửa sổ phụ session). */
  broadcast(channel: string, value: unknown): void;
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

/** Kênh invoke trả `BridgeResult`: chỉ nhận từ renderer app; sender lạ → `unsupported` + log, không gọi `fn`. */
function handleTrusted(opts: BridgeOptions, channel: string, fn: (...args: unknown[]) => unknown): void {
  opts.ipcMain.handle(channel, (e, ...args: unknown[]) => {
    if (isTrustedSender(e)) return handleBridge(() => fn(...args));
    opts.log('bridge:untrusted-sender', { channel });
    return { ok: false, error: apiError('unsupported', 'Sender không hợp lệ', { reason: 'untrusted_sender' }) } satisfies BridgeResult<never>;
  });
}

export function installBridge(opts: BridgeOptions): SubscriptionHub {
  const hub = createSubscriptionHub(
    opts.engine,
    (err) => opts.log('bridge:push-error', { message: redactSecrets(err instanceof Error ? err.message : String(err)) }),
    () => !['failed', 'stopped'].includes(opts.engine.state()),
  );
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

  opts.ipcMain.handle(IPC.call, async (e, name: unknown, input: unknown) => {
    if (!isTrustedSender(e)) {
      rejected(IPC.call);
      return { ok: false, error: apiError('unsupported', 'Sender không hợp lệ', { reason: 'untrusted_sender' }) } satisfies CallResult;
    }
    const senderId = e.sender.id;
    const res = await handleCall(opts.engine, name, input);
    if (res.ok) opts.onCommand(name as string, input, senderId);
    return res;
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
  opts.ipcMain.on(IPC.openProject, (e, projectId: unknown) => {
    if (!isTrustedSender(e) || !opts.openProject(projectId)) rejected(IPC.openProject);
  });
  opts.ipcMain.on(IPC.focusMain, (e, target: unknown) => {
    if (!isTrustedSender(e) || !opts.focusMain(target)) rejected(IPC.focusMain);
  });
  opts.ipcMain.handle(IPC.projectDrafts, (e, projectId: unknown) => {
    if (isTrustedSender(e)) return handleBridge(() => opts.projectDrafts(projectId, e.sender.id));
    rejected(IPC.projectDrafts);
    return { ok: false, error: apiError('unsupported', 'Sender không hợp lệ', { reason: 'untrusted_sender' }) } satisfies BridgeResult<never>;
  });
  handleTrusted(opts, IPC.auditState, () => opts.audit.state());
  handleTrusted(opts, IPC.auditRotateKey, () => opts.audit.rotateKey());
  handleTrusted(opts, IPC.auditResetKey, (reason) => opts.audit.resetKey(reason));
  handleTrusted(opts, IPC.openExternal, (url) => opts.shell.openExternal(url));
  handleTrusted(opts, IPC.openSessionFolder, (sessionId) => opts.shell.openSessionFolder(sessionId));
  handleTrusted(opts, IPC.openLicenses, () => opts.shell.openLicenses());
  handleTrusted(opts, IPC.engineStateGet, () => opts.connection.connection());
  handleTrusted(opts, IPC.engineRestart, () => opts.connection.restart());
  opts.connection.onConnection((c) => opts.broadcast(IPC.engineState, c));
  return hub;
}
