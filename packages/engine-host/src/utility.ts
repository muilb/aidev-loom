// Engine trong Electron utilityProcess (01 §2, ADR-001): main gửi `init` + MessagePort qua `process.parentPort`,
// engine trả `ready` / `audit` / `fatal` / `stopped` (contracts/engine-wire.ts). Engine API đi trên MessagePort.
import {
  API_VERSION, EngineInitSchema, type EngineStatus, MainControlSchema, redactSecrets,
} from '@aidev/contracts';
import { type Engine, type EngineOptions, startEngine } from './engine.ts';
import { safeMessage } from './router.ts';
import { type ElectronPortLike, electronPortTransport } from './transports.ts';

/** `process.parentPort` của utilityProcess (kiểu tối thiểu, không phụ thuộc gói electron). */
export interface ParentPortLike {
  on(event: 'message', listener: (e: { data: unknown; ports?: readonly ElectronPortLike[] }) => void): unknown;
  postMessage(msg: EngineStatus): void;
}

export interface UtilityOptions {
  exit?: (code: number) => void;
  onError?: (err: unknown) => void;
  /** Ghi đè tuỳ chọn engine (test: `dbFile: ':memory:'`, timers giả). */
  engine?: Partial<Omit<EngineOptions, 'aidevHome' | 'keyring'>>;
  now?: () => number;
}

function errorCode(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(code) ? code : 'engine_start_failed';
}

/** Chạy engine theo giao thức parentPort. Trả về hàm lấy engine hiện tại (test). */
export function runUtilityProcess(parent: ParentPortLike, opts: UtilityOptions = {}): () => Engine | null {
  const onError = opts.onError ?? (() => {});
  const now = opts.now ?? Date.now;
  let engine: Engine | null = null;
  let started = false;

  function init(data: unknown, ports: readonly ElectronPortLike[] | undefined): void {
    started = true;
    const parsed = EngineInitSchema.safeParse(data);
    const port = ports?.[0];
    if (!parsed.success || !port) {
      parent.postMessage({ type: 'fatal', code: 'invalid_init', message: 'init không hợp lệ hoặc thiếu MessagePort' });
      return;
    }
    const { aidevHome, keyring, forkedAt } = parsed.data;
    try {
      engine = startEngine({ ...opts.engine, aidevHome, keyring, onError });
    } catch (err) {
      parent.postMessage({ type: 'fatal', code: errorCode(err), message: redactSecrets(safeMessage(err)).slice(0, 4000) });
      return;
    }
    engine.connect(electronPortTransport(port));
    const startupMs = Math.max(0, Math.round(now() - forkedAt));
    parent.postMessage({ type: 'ready', apiVersion: API_VERSION, pid: process.pid, startupMs, audit: engine.audit() });
  }

  function control(data: unknown): void {
    const msg = MainControlSchema.safeParse(data);
    if (!msg.success || !engine) return onError(new Error('engine-host: thông điệp điều khiển không hợp lệ'));
    if (msg.data.type === 'shutdown') {
      engine.close();
      engine = null;
      parent.postMessage({ type: 'stopped' });
      return opts.exit?.(0);
    }
    try {
      engine.setKeyring(msg.data.keyring, msg.data.confirmReset);
    } catch (err) {
      onError(err);
    }
    parent.postMessage({ type: 'audit', audit: engine.audit() });
  }

  parent.on('message', (e) => (started ? control(e.data) : init(e.data, e.ports)));
  return () => engine;
}
