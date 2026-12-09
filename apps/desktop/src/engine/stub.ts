// Engine TỐI THIỂU chạy trong Electron utilityProcess (01 §2) cho T-16-01: nhận init + MessagePort từ main,
// báo `ready`, trả `pong` cho mỗi `ping`. Không biết gì về UI.
// Thay bằng entry engine thật của `@aidev/engine-host` (T-04-07, luồng N-a) ở T-16-02.
// Bundle bằng esbuild thành out/engine.mjs (ESM — ADR-001: SDK cần import.meta.url ở top-level).
import type { MessagePortMain } from 'electron';
import { isEngineInit, isMainToEngine } from '../shared/engine-wire.ts';
import type { EngineInit, EngineToMain } from '../shared/engine-wire.ts';

/** Nhỏ nhất có thể nối vào cả `MessagePortMain` thật lẫn port giả trong test. */
export interface PortLike {
  postMessage(m: EngineToMain): void;
  on(event: 'message', cb: (e: { data: unknown }) => void): unknown;
  start(): void;
}

export function serve(init: EngineInit, port: PortLike, now: () => number = Date.now): void {
  port.on('message', (e) => {
    if (isMainToEngine(e.data)) port.postMessage({ type: 'pong', id: e.data.id });
  });
  port.start();
  port.postMessage({
    type: 'ready',
    pid: process.pid,
    startupMs: Math.max(0, now() - init.forkedAt),
    versions: { node: process.versions.node, electron: process.versions['electron'] ?? '?' },
  });
}

// `parentPort` chỉ có trong utilityProcess; nạp file này trong Node thường (test) thì bỏ qua.
const parentPort = (process as { parentPort?: NodeJS.Process['parentPort'] }).parentPort;
parentPort?.once('message', (e) => {
  const port: MessagePortMain | undefined = e.ports[0];
  if (!isEngineInit(e.data) || !port) throw new Error('engine: init không hợp lệ hoặc thiếu MessagePort');
  serve(e.data, port);
});
