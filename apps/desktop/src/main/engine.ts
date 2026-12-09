// Mở engine bằng Electron utilityProcess (01 §2, ADR-001) và nối một MessagePort riêng cho main ⇄ engine.
// Bản T-16-01: chỉ `ready` + `ping`. T-16-02 thay phần thông điệp bằng RPC của engine-host (T-04-07).
import { MessageChannelMain, utilityProcess } from 'electron';
import type { UtilityProcess } from 'electron';
import { isEngineToMain } from '../shared/engine-wire.ts';
import type { EngineInit, EngineToMain, MainToEngine } from '../shared/engine-wire.ts';
import { engineEnv } from './engine-env.ts';
import type { Log } from './log.ts';

export interface EngineInfo {
  pid: number;
  startupMs: number;
  versions: { node: string; electron: string };
}

export interface EngineConnection {
  /** Resolve khi engine báo `ready` qua MessagePort. */
  readonly ready: Promise<EngineInfo>;
  /** Gửi `ping`, resolve thời gian khứ hồi (ms) khi nhận `pong`. */
  ping(timeoutMs?: number): Promise<number>;
  kill(): void;
}

export interface StartEngineOptions {
  entry: string;
  init: Omit<EngineInit, 'type' | 'forkedAt'>;
  log: Log;
}

export function startEngine(opts: StartEngineOptions): EngineConnection {
  const forkedAt = Date.now();
  const child: UtilityProcess = utilityProcess.fork(opts.entry, [], {
    serviceName: 'aidev-engine',
    stdio: 'pipe',
    env: engineEnv(process.env),
  });
  const { port1, port2 } = new MessageChannelMain();
  const pending = new Map<number, { resolve: (ms: number) => void; reject: (e: Error) => void; sentAt: number }>();
  let nextId = 1;
  let onReady: (i: EngineInfo) => void = () => undefined;
  let onFail: (e: Error) => void = () => undefined;
  const ready = new Promise<EngineInfo>((res, rej) => {
    onReady = res;
    onFail = rej;
  });

  const handle = (m: EngineToMain): void => {
    if (m.type === 'ready') {
      opts.log('engine:ready', { pid: m.pid, startupMs: m.startupMs, versions: m.versions });
      onReady({ pid: m.pid, startupMs: m.startupMs, versions: m.versions });
      return;
    }
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    p.resolve(Date.now() - p.sentAt);
  };

  port1.on('message', (e) => {
    if (isEngineToMain(e.data)) handle(e.data);
    else opts.log('engine:bad-message', {});
  });
  port1.start();
  child.stdout?.on('data', (b: Buffer) => opts.log('engine:stdout', { text: b.toString('utf8').trimEnd() }));
  child.stderr?.on('data', (b: Buffer) => opts.log('engine:stderr', { text: b.toString('utf8').trimEnd() }));
  child.on('spawn', () => opts.log('engine:spawn', { pid: child.pid, ms: Date.now() - forkedAt }));
  child.on('exit', (code) => {
    opts.log('engine:exit', { code });
    const err = new Error(`engine đã thoát (code ${code})`);
    onFail(err);
    for (const p of pending.values()) p.reject(err);
    pending.clear();
  });
  const init: EngineInit = { type: 'init', ...opts.init, forkedAt };
  child.postMessage(init, [port2]);

  return {
    ready,
    ping(timeoutMs = 10_000) {
      const id = nextId++;
      return new Promise<number>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`engine không trả pong sau ${timeoutMs} ms`));
        }, timeoutMs);
        const done = <T>(f: (v: T) => void) => (v: T): void => {
          clearTimeout(timer);
          f(v);
        };
        pending.set(id, { resolve: done(resolve), reject: done(reject), sentAt: Date.now() });
        const msg: MainToEngine = { type: 'ping', id };
        port1.postMessage(msg);
      });
    },
    kill() {
      child.kill();
    },
  };
}
