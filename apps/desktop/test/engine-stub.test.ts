import { describe, expect, it } from 'vitest';
import { serve } from '../src/engine/stub.ts';
import type { PortLike } from '../src/engine/stub.ts';
import { isEngineInit, isEngineToMain, isMainToEngine } from '../src/shared/engine-wire.ts';
import type { EngineInit, EngineToMain } from '../src/shared/engine-wire.ts';

function fakePort(): PortLike & { sent: EngineToMain[]; emit(data: unknown): void; started: boolean } {
  let cb: (e: { data: unknown }) => void = () => undefined;
  const port = {
    sent: [] as EngineToMain[],
    started: false,
    postMessage: (m: EngineToMain) => void port.sent.push(m),
    on: (_ev: 'message', f: (e: { data: unknown }) => void) => {
      cb = f;
    },
    start: () => {
      port.started = true;
    },
    emit: (data: unknown) => cb({ data }),
  };
  return port;
}

const INIT: EngineInit = { type: 'init', aidevHome: 'C:\\a b', isPackaged: true, resourcesPath: 'C:\\r', forkedAt: 1000 };

describe('engine tối thiểu (T-16-01) — MessagePort', () => {
  it('báo ready kèm thời gian khởi động, rồi trả pong đúng id', () => {
    const port = fakePort();
    serve(INIT, port, () => 1450);
    expect(port.started).toBe(true);
    expect(port.sent[0]).toMatchObject({ type: 'ready', pid: process.pid, startupMs: 450 });
    port.emit({ type: 'ping', id: 7 });
    port.emit({ type: 'ping', id: 8 });
    expect(port.sent.slice(1)).toEqual([
      { type: 'pong', id: 7 },
      { type: 'pong', id: 8 },
    ]);
  });

  it('bỏ qua thông điệp lạ', () => {
    const port = fakePort();
    serve(INIT, port);
    for (const junk of [null, 'ping', { type: 'ping' }, { type: 'ping', id: 1.5 }, { type: 'exec', id: 1 }]) port.emit(junk);
    expect(port.sent.map((m) => m.type)).toEqual(['ready']);
  });

  it('kiểu thông điệp main ⇄ engine', () => {
    expect(isEngineInit(INIT)).toBe(true);
    expect(isEngineInit({ ...INIT, aidevHome: 1 })).toBe(false);
    expect(isEngineInit(null)).toBe(false);
    expect(isMainToEngine({ type: 'ping', id: 1 })).toBe(true);
    expect(isEngineToMain({ type: 'pong', id: 1 })).toBe(true);
    expect(isEngineToMain({ type: 'ready', pid: 1, startupMs: 2, versions: {} })).toBe(true);
    expect(isEngineToMain({ type: 'ready', pid: '1' })).toBe(false);
    expect(isEngineToMain(undefined)).toBe(false);
  });
});
