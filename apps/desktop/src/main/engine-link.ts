// Phía main của kết nối engine (01 §2, ADR-001, contracts/engine-wire.ts): trạng thái qua parentPort của
// utilityProcess (`ready` / `audit` / `fatal` / `stopped`), Engine API qua MỘT MessagePort với MỘT `EngineClient`
// cho cả app (NFR-03). Không import electron (test chạy với engine-host thật trong tiến trình).
import {
  type ApiInput, type ApiName, type ApiOutput, type AuditKeyStatus, type AuditKeyring, type EngineApi, type EngineClient, type EngineStatus,
  type EngineTransport, type StationKeyOutcome, type StationKeyRequest,
  EngineStatusSchema, type MainControl, type Topic, type TopicEvent, ApiFailure, ENGINE_UNAVAILABLE, apiError,
  createEngineClient, redactSecrets, STORE_SCHEMA_TOO_NEW,
} from '@aidev/contracts';
import { errorText, type Log } from './log.ts';

/** `UtilityProcess` (tối thiểu): trạng thái engine tới qua `message`, điều khiển gửi bằng `postMessage`. */
export interface EngineChildLike {
  postMessage(msg: MainControl): void;
  on(event: 'message', listener: (msg: unknown) => void): unknown;
  on(event: 'exit', listener: (code: number) => void): unknown;
  kill(): unknown;
  readonly pid?: number | undefined;
}

/** `MessagePortMain` (tối thiểu) — đầu của main. */
export interface MainPortLike {
  postMessage(msg: unknown): void;
  on(event: 'message', listener: (e: { data: unknown }) => void): unknown;
  off(event: 'message', listener: (e: { data: unknown }) => void): unknown;
  start(): void;
  close(): void;
}

export interface EngineReady {
  pid: number;
  startupMs: number;
  audit: AuditKeyStatus;
  /** Vừa nâng cấu trúc dữ liệu mà không giữ được bản cũ (F16 R32). */
  oldDataNotKept?: true | undefined;
}

export type EngineState = 'starting' | 'ready' | 'failed' | 'stopped';

/** Vì sao kết nối đóng: tiến trình thoát, engine báo `fatal` (`data_too_new`: vì dữ liệu do bản app mới hơn ghi), hay engine báo `stopped` (sau `shutdown`). */
export type EngineEnd = 'exited' | 'fatal' | 'data_too_new' | 'stopped';

export interface EngineLink extends EngineApi {
  /** Resolve khi engine báo `ready`; reject khi `fatal` hoặc engine thoát trước đó. */
  readonly ready: Promise<EngineReady>;
  /** Resolve khi engine đã chép dữ liệu cũ (và nâng) lâu hơn `slowCopyMs` mà chưa `ready` (F16 R32); phần lớn các lần mở không bao giờ resolve. */
  readonly copying: Promise<void>;
  /** Resolve một lần khi kết nối đóng (`failed` / `stopped`), kèm lý do; không bao giờ reject. */
  readonly closed: Promise<EngineEnd>;
  state(): EngineState;
  /** Trạng thái khoá audit mới nhất (`null` = chưa `ready`). */
  audit(): AuditKeyStatus | null;
  /**
   * Gửi keyring mới (`MainControl keyring`, ADR-007): engine ghi `key_rotated` / `key_reset` nếu cần rồi báo `audit`.
   * Resolve với trạng thái đó; reject khi engine dừng / lỗi hoặc quá `timeoutMs`.
   */
  setKeyring(keyring: AuditKeyring | null, confirmReset?: string, timeoutMs?: number): Promise<AuditKeyStatus>;
  /** Gửi `shutdown`, chờ `stopped` / thoát tối đa `timeoutMs`, rồi `terminate()`; luôn resolve để app thoát được. */
  stop(timeoutMs?: number): Promise<void>;
  /**
   * Dừng hẳn tiến trình engine: kill, chờ `exit` tối đa `graceMs`, quá hạn thì buộc dừng và chờ thêm `graceMs`.
   * `true` = tiến trình đã thoát; `false` = buộc dừng rồi mà vẫn sống (gọi lại = thử dừng thêm lần nữa). Gọi trong lúc
   * đang dừng thì dùng chung một lần chờ. Không bao giờ reject.
   */
  terminate(): Promise<boolean>;
}

export interface LinkOptions {
  /** Chờ `exit` sau mỗi lần kill (ms). */
  graceMs?: number;
  /** Buộc dừng khi tiến trình không thoát sau `kill()` (mặc định SIGKILL; Windows: TerminateProcess). */
  forceKill?: (pid: number) => void;
  /** Engine xin cất hoặc xoá (`null`) khoá trạm (F17 R31); vắng = luôn báo không cất được. */
  saveStationKey?: ((key: string | null) => Promise<StationKeyOutcome>) | undefined;
  /** Engine báo bắt đầu chép dữ liệu cũ mà quá chừng này vẫn chưa `ready` thì `copying` resolve (F16 R32). */
  slowCopyMs?: number;
}

const DEFAULT_GRACE_MS = 2000;
const SLOW_COPY_MS = 2000;

function sigkill(pid: number): void {
  process.kill(pid, 'SIGKILL');
}

function unavailable(): ApiFailure {
  return new ApiFailure(apiError('internal', 'Engine không chạy', { reason: ENGINE_UNAVAILABLE }));
}

/** Transport của client trên `MessagePortMain` (message tới dạng `{ data }`). */
function portTransport(port: MainPortLike): EngineTransport {
  return {
    send: (msg) => port.postMessage(msg),
    onMessage(handler) {
      const listener = (e: { data: unknown }): void => handler(e.data);
      port.on('message', listener);
      port.start();
      return () => void port.off('message', listener);
    },
  };
}

class EngineLinkImpl implements EngineLink {
  readonly ready: Promise<EngineReady>;
  readonly copying: Promise<void>;
  readonly closed: Promise<EngineEnd>;
  private markCopying: () => void = () => undefined;
  private markClosed: (end: EngineEnd) => void = () => undefined;
  private current: EngineState = 'starting';
  private auditState: AuditKeyStatus | null = null;
  private settle: { resolve(r: EngineReady): void; reject(e: Error): void } | null = null;
  private readonly stopWaiters: (() => void)[] = [];
  /** Lượt `setKeyring` chờ `audit` (FIFO: engine xử lý thông điệp điều khiển theo thứ tự). */
  private readonly auditWaiters: { resolve(s: AuditKeyStatus): void; reject(e: Error): void }[] = [];
  private stopRequested = false;
  /** Tiến trình đã báo `exit`. */
  private exited = false;
  private readonly exitWaiters: (() => void)[] = [];
  private termination: Promise<boolean> | null = null;
  private readonly client: EngineClient;
  private readonly child: EngineChildLike;
  private readonly port: MainPortLike;
  private readonly log: Log;
  private readonly graceMs: number;
  private readonly forceKill: (pid: number) => void;
  private readonly saveStationKey: LinkOptions['saveStationKey'];
  private readonly slowCopyMs: number;
  /** Đếm ở main vì lúc chép, engine bị chặn: hẹn giờ đặt bên engine không chạy được (F16 R32). */
  private copyTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(child: EngineChildLike, port: MainPortLike, log: Log, opts: LinkOptions = {}) {
    this.child = child;
    this.port = port;
    this.log = log;
    this.graceMs = opts.graceMs ?? DEFAULT_GRACE_MS;
    this.forceKill = opts.forceKill ?? sigkill;
    this.saveStationKey = opts.saveStationKey;
    this.slowCopyMs = opts.slowCopyMs ?? SLOW_COPY_MS;
    this.ready = new Promise<EngineReady>((resolve, reject) => (this.settle = { resolve, reject }));
    // Tránh unhandled rejection khi không ai chờ `ready` (lỗi đã ghi log).
    this.ready.catch(() => undefined);
    this.copying = new Promise<void>((resolve) => (this.markCopying = resolve));
    this.closed = new Promise<EngineEnd>((resolve) => (this.markClosed = resolve));
    this.client = createEngineClient(portTransport(port), {
      onError: (err) => log('engine:client-error', { message: errorText(err) }),
    });
    child.on('message', (raw) => {
      const msg = EngineStatusSchema.safeParse(raw);
      if (msg.success) this.onStatus(msg.data);
      else log('engine:bad-status', {});
    });
    child.on('exit', (code) => {
      log('engine:exit', { code });
      this.exited = true;
      for (const w of this.exitWaiters.splice(0)) w();
      // Sau `shutdown`, `exit` có thể tới trước `stopped` (hai kênh khác nhau) — vẫn là dừng gọn.
      const why = new Error(`engine đã thoát (code ${code})`);
      if (this.stopRequested) this.finish('stopped', why, 'stopped');
      else this.finish('failed', why, 'exited');
    });
  }

  state(): EngineState {
    return this.current;
  }

  audit(): AuditKeyStatus | null {
    return this.auditState;
  }

  call<N extends ApiName>(name: N, input: ApiInput<N>): Promise<ApiOutput<N>> {
    return this.down() ? Promise.reject(unavailable()) : this.client.call(name, input);
  }

  subscribe<T extends Topic>(topic: T, onEvents: (events: TopicEvent<T>[]) => void): () => void {
    return this.down() ? () => undefined : this.client.subscribe(topic, onEvents);
  }

  async setKeyring(keyring: AuditKeyring | null, confirmReset?: string, timeoutMs = 10_000): Promise<AuditKeyStatus> {
    if (this.current === 'starting') await this.ready;
    if (this.down()) throw new Error('engine không chạy');
    return new Promise<AuditKeyStatus>((resolve, reject) => {
      const waiter = {
        resolve: (s: AuditKeyStatus): void => {
          clearTimeout(timer);
          resolve(s);
        },
        reject: (e: Error): void => {
          clearTimeout(timer);
          reject(e);
        },
      };
      const timer = setTimeout(() => {
        const i = this.auditWaiters.indexOf(waiter);
        if (i >= 0) this.auditWaiters.splice(i, 1);
        reject(new Error('engine không trả trạng thái khoá audit'));
      }, timeoutMs);
      this.auditWaiters.push(waiter);
      // Không log thông điệp này: có vật liệu khoá.
      this.child.postMessage({ type: 'keyring', keyring, ...(confirmReset ? { confirmReset } : {}) });
    });
  }

  async stop(timeoutMs = 3000): Promise<void> {
    if (!this.down()) await this.requestShutdown(timeoutMs);
    // Engine đã báo `stopped` → nó tự thoát; chỉ kill khi không thoát trong `graceMs`.
    if (this.stopRequested && !this.termination) await this.waitExit();
    await this.terminate();
  }

  terminate(): Promise<boolean> {
    this.termination ??= this.killAndWait().then((exited) => {
      // Chưa dừng được → lần gọi sau thử lại từ đầu.
      if (!exited) this.termination = null;
      return exited;
    });
    return this.termination;
  }

  /** `shutdown` → chờ `stopped` / `exit` tối đa `timeoutMs`; quá hạn thì `terminate()`. */
  private requestShutdown(timeoutMs: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.log('engine:stop-timeout', { timeoutMs });
        void this.terminate();
        this.finish('stopped', new Error('engine không dừng trong hạn'), 'stopped');
      }, timeoutMs);
      this.stopWaiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
      if (this.stopRequested) return;
      this.stopRequested = true;
      this.child.postMessage({ type: 'shutdown' });
    });
  }

  private async killAndWait(): Promise<boolean> {
    if (this.exited) return true;
    this.child.kill();
    if (await this.waitExit()) return true;
    const pid = this.child.pid;
    this.log('engine:kill-timeout', { graceMs: this.graceMs });
    if (pid !== undefined) {
      try {
        this.forceKill(pid);
      } catch (err) {
        this.log('engine:force-kill-error', { code: (err as NodeJS.ErrnoException).code ?? 'unknown' });
      }
    }
    if (await this.waitExit()) return true;
    this.log('engine:still-running', { pid });
    return false;
  }

  /** `true` khi tiến trình thoát trong `graceMs`. */
  private waitExit(): Promise<boolean> {
    if (this.exited) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(() => {
        const i = this.exitWaiters.indexOf(done);
        if (i >= 0) this.exitWaiters.splice(i, 1);
        resolve(false);
      }, this.graceMs);
      this.exitWaiters.push(done);
    });
  }

  private down(): boolean {
    return this.current === 'failed' || this.current === 'stopped';
  }

  private finish(next: 'failed' | 'stopped', why: Error, end: EngineEnd): void {
    if (this.down()) return;
    this.current = next;
    this.stopCopyTimer();
    this.markClosed(end);
    this.settle?.reject(why);
    this.client.dispose();
    this.port.close();
    for (const w of this.stopWaiters.splice(0)) w();
    for (const w of this.auditWaiters.splice(0)) w.reject(why);
    // `fatal`: tiến trình còn sống nhưng không dùng được nữa → dừng hẳn ngay, không để nó chạy song song engine mới.
    if (end === 'fatal' || end === 'data_too_new') void this.terminate();
  }

  private onCopyStart(): void {
    if (this.current !== 'starting' || this.copyTimer) return;
    this.log('engine:copy-started', {});
    this.copyTimer = setTimeout(() => {
      this.copyTimer = null;
      this.log('engine:copying-old-data', {});
      this.markCopying();
    }, this.slowCopyMs);
  }

  private stopCopyTimer(): void {
    if (this.copyTimer) clearTimeout(this.copyTimer);
    this.copyTimer = null;
  }

  /** Không log thông điệp này: có khoá. */
  private async onStationKey(msg: StationKeyRequest): Promise<void> {
    if (this.down()) return;
    const result: StationKeyOutcome = (await this.saveStationKey?.(msg.key)) ?? { ok: false, reason: 'write_failed' };
    if (!this.down()) this.child.postMessage({ type: 'station_key', requestId: msg.requestId, ...result });
  }

  private onStatus(msg: EngineStatus): void {
    switch (msg.type) {
      case 'ready':
        this.auditState = msg.audit;
        if (this.current !== 'starting') return;
        this.current = 'ready';
        this.stopCopyTimer();
        this.log('engine:ready', { pid: msg.pid, startupMs: msg.startupMs, audit: msg.audit, apiVersion: msg.apiVersion, ...(msg.oldDataNotKept ? { oldDataNotKept: true } : {}) });
        this.settle?.resolve({ pid: msg.pid, startupMs: msg.startupMs, audit: msg.audit, oldDataNotKept: msg.oldDataNotKept });
        return;
      case 'copying_old_data':
        return this.onCopyStart();
      case 'audit':
        this.auditState = msg.audit;
        this.log('engine:audit', { audit: msg.audit });
        this.auditWaiters.shift()?.resolve(msg.audit);
        return;
      case 'fatal':
        this.log('engine:fatal', { code: msg.code, message: redactSecrets(msg.message) });
        this.finish('failed', new Error(`engine fatal: ${msg.code}`), msg.code === STORE_SCHEMA_TOO_NEW ? 'data_too_new' : 'fatal');
        return;
      case 'station_key':
        void this.onStationKey(msg);
        return;
      case 'stopped':
        this.log('engine:stopped', {});
        this.finish('stopped', new Error('engine đã dừng'), 'stopped');
        return;
    }
  }
}

export function linkEngine(child: EngineChildLike, port: MainPortLike, log: Log, opts?: LinkOptions): EngineLink {
  return new EngineLinkImpl(child, port, log, opts);
}
