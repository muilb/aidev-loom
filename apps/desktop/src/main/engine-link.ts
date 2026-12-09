// Phía main của kết nối engine (01 §2, ADR-001, contracts/engine-wire.ts): trạng thái qua parentPort của
// utilityProcess (`ready` / `audit` / `fatal` / `stopped`), Engine API qua MỘT MessagePort với MỘT `EngineClient`
// cho cả app (NFR-03). Không import electron (test chạy với engine-host thật trong tiến trình).
import {
  type ApiInput, type ApiName, type ApiOutput, type AuditKeyState, type EngineApi, type EngineClient, type EngineStatus,
  type EngineTransport,
  EngineStatusSchema, type MainControl, type Topic, type TopicEvent, ApiFailure, apiError, createEngineClient,
  redactSecrets,
} from '@aidev/contracts';
import type { Log } from './log.ts';

/** `UtilityProcess` (tối thiểu): trạng thái engine tới qua `message`, điều khiển gửi bằng `postMessage`. */
export interface EngineChildLike {
  postMessage(msg: MainControl): void;
  on(event: 'message', listener: (msg: unknown) => void): unknown;
  on(event: 'exit', listener: (code: number) => void): unknown;
  kill(): unknown;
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
  audit: AuditKeyState;
}

export type EngineState = 'starting' | 'ready' | 'failed' | 'stopped';

export interface EngineLink extends EngineApi {
  /** Resolve khi engine báo `ready`; reject khi `fatal` hoặc engine thoát trước đó. */
  readonly ready: Promise<EngineReady>;
  state(): EngineState;
  /** Trạng thái khoá audit mới nhất (`null` = chưa `ready`). */
  audit(): AuditKeyState | null;
  /** Gửi `shutdown`, chờ `stopped` / thoát tối đa `timeoutMs` rồi kill. */
  stop(timeoutMs?: number): Promise<void>;
}

export const ENGINE_UNAVAILABLE = 'engine_unavailable';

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
  private current: EngineState = 'starting';
  private auditState: AuditKeyState | null = null;
  private settle: { resolve(r: EngineReady): void; reject(e: Error): void } | null = null;
  private readonly stopWaiters: (() => void)[] = [];
  private stopRequested = false;
  private readonly client: EngineClient;
  private readonly child: EngineChildLike;
  private readonly port: MainPortLike;
  private readonly log: Log;

  constructor(child: EngineChildLike, port: MainPortLike, log: Log) {
    this.child = child;
    this.port = port;
    this.log = log;
    this.ready = new Promise<EngineReady>((resolve, reject) => (this.settle = { resolve, reject }));
    // Tránh unhandled rejection khi không ai chờ `ready` (lỗi đã ghi log).
    this.ready.catch(() => undefined);
    this.client = createEngineClient(portTransport(port), {
      onError: (err) => log('engine:client-error', { message: redactSecrets(err instanceof Error ? err.message : String(err)) }),
    });
    child.on('message', (raw) => {
      const msg = EngineStatusSchema.safeParse(raw);
      if (msg.success) this.onStatus(msg.data);
      else log('engine:bad-status', {});
    });
    child.on('exit', (code) => {
      log('engine:exit', { code });
      // Sau `shutdown`, `exit` có thể tới trước `stopped` (hai kênh khác nhau) — vẫn là dừng gọn.
      this.finish(this.stopRequested ? 'stopped' : 'failed', new Error(`engine đã thoát (code ${code})`));
    });
  }

  state(): EngineState {
    return this.current;
  }

  audit(): AuditKeyState | null {
    return this.auditState;
  }

  call<N extends ApiName>(name: N, input: ApiInput<N>): Promise<ApiOutput<N>> {
    return this.down() ? Promise.reject(unavailable()) : this.client.call(name, input);
  }

  subscribe<T extends Topic>(topic: T, onEvents: (events: TopicEvent<T>[]) => void): () => void {
    return this.down() ? () => undefined : this.client.subscribe(topic, onEvents);
  }

  stop(timeoutMs = 3000): Promise<void> {
    if (this.down()) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.log('engine:stop-timeout', { timeoutMs });
        this.child.kill();
        this.finish('stopped', new Error('engine bị kill khi dừng'));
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

  private down(): boolean {
    return this.current === 'failed' || this.current === 'stopped';
  }

  private finish(next: 'failed' | 'stopped', why: Error): void {
    if (this.down()) return;
    this.current = next;
    this.settle?.reject(why);
    this.client.dispose();
    this.port.close();
    for (const w of this.stopWaiters.splice(0)) w();
  }

  private onStatus(msg: EngineStatus): void {
    switch (msg.type) {
      case 'ready':
        this.auditState = msg.audit;
        if (this.current !== 'starting') return;
        this.current = 'ready';
        this.log('engine:ready', { pid: msg.pid, startupMs: msg.startupMs, audit: msg.audit, apiVersion: msg.apiVersion });
        this.settle?.resolve({ pid: msg.pid, startupMs: msg.startupMs, audit: msg.audit });
        return;
      case 'audit':
        this.auditState = msg.audit;
        this.log('engine:audit', { audit: msg.audit });
        return;
      case 'fatal':
        this.log('engine:fatal', { code: msg.code, message: redactSecrets(msg.message) });
        this.finish('failed', new Error(`engine fatal: ${msg.code}`));
        return;
      case 'stopped':
        this.log('engine:stopped', {});
        this.finish('stopped', new Error('engine đã dừng'));
        return;
    }
  }
}

export function linkEngine(child: EngineChildLike, port: MainPortLike, log: Log): EngineLink {
  return new EngineLinkImpl(child, port, log);
}
