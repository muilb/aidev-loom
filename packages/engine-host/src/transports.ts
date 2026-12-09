// Transport của router: MessagePort (Electron utilityProcess) và stdio NDJSON (headless, aidev-cli).
import type { Readable, Writable } from 'node:stream';
import type { ServerTransport } from './router.ts';

/** Cổng kiểu Electron `MessagePortMain`: message tới dạng event `{ data }`. */
export interface ElectronPortLike {
  postMessage(msg: unknown): void;
  on(event: 'message', listener: (e: { data: unknown }) => void): unknown;
  off?(event: 'message', listener: (e: { data: unknown }) => void): unknown;
  start?(): void;
  close?(): void;
}

export function electronPortTransport(port: ElectronPortLike): ServerTransport {
  return {
    send: (msg) => port.postMessage(msg),
    onMessage(handler) {
      const listener = (e: { data: unknown }) => handler(e.data);
      port.on('message', listener);
      port.start?.();
      return () => void port.off?.('message', listener);
    },
  };
}

export interface StdioTransport extends ServerTransport {
  /** Resolve khi input kết thúc (client đóng stdin). */
  readonly ended: Promise<void>;
}

/**
 * Mỗi dòng một message JSON (NDJSON, UTF-8). Chấp nhận CRLF (Windows); dòng rỗng bỏ qua;
 * dòng không phải JSON → `onError` (không có id để trả lời).
 */
export function stdioTransport(input: Readable, output: Writable, onError: (err: unknown) => void = () => {}): StdioTransport {
  const handlers = new Set<(raw: unknown) => void>();
  let rest = '';
  const deliver = (line: string) => {
    const text = line.endsWith('\r') ? line.slice(0, -1) : line;
    if (text.trim() === '') return;
    let msg: unknown;
    try {
      msg = JSON.parse(text);
    } catch {
      onError(new Error('engine-host: dòng stdio không phải JSON, bỏ qua'));
      return;
    }
    for (const h of [...handlers]) h(msg);
  };
  input.setEncoding('utf8');
  input.on('data', (chunk: string) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) deliver(line);
  });
  const ended = new Promise<void>((resolve) => {
    input.once('end', () => {
      deliver(rest);
      rest = '';
      resolve();
    });
    input.once('close', () => resolve());
  });
  return {
    ended,
    send: (msg) => void output.write(`${JSON.stringify(msg)}\n`),
    onMessage(handler) {
      handlers.add(handler);
      return () => void handlers.delete(handler);
    },
  };
}
