// T-04-35: engine thoát / lỗi giữa chừng thì renderer phải được báo (AC-16-26). Không dùng engine-host thật: tiến trình và
// MessagePort giả, đủ để thấy main làm gì khi `exit` tới giữa một lời gọi và khi cửa sổ đang nghe topic.
import { ENGINE_UNAVAILABLE, type EngineConnection, type Topic } from '@aidev/contracts';
import { describe, expect, it, vi } from 'vitest';
import { installBridge } from '../src/main/bridge.ts';
import { type EngineChildLike, type MainPortLike, linkEngine } from '../src/main/engine-link.ts';
import { superviseEngine } from '../src/main/engine-supervisor.ts';
import { IPC } from '../src/shared/ipc.ts';

const A = 'session:01J0000000000000000000000A' as Topic;

/** Tiến trình engine giả: không trả lời gì, chỉ `exit` khi test gọi. */
function deadEngine() {
  const onExit = new Set<(code: number) => void>();
  const child: EngineChildLike = {
    postMessage: () => undefined,
    on: ((ev: string, l: (x: never) => void) => void (ev === 'exit' && onExit.add(l as (c: number) => void))) as EngineChildLike['on'],
    kill: vi.fn(),
  };
  const sent: unknown[] = [];
  const port: MainPortLike = { postMessage: (m) => void sent.push(m), on: () => undefined, off: () => undefined, start: () => undefined, close: () => undefined };
  const link = linkEngine(child, port, () => undefined);
  return { link, sent, exit: (code: number) => onExit.forEach((l) => l(code)) };
}

/** ipcMain + webContents giả (như bridge.test.ts). */
function fakeIpc() {
  const ons = new Map<string, (e: unknown, ...args: unknown[]) => void>();
  const handles = new Map<string, (e: unknown, ...args: unknown[]) => unknown>();
  const ipcMain = {
    handle: (ch: string, h: (e: unknown, ...args: unknown[]) => unknown) => void handles.set(ch, h),
    on: (ch: string, h: (e: unknown, ...args: unknown[]) => void) => void ons.set(ch, h),
  };
  const sender = (id: number) => {
    const sent: unknown[][] = [];
    return { id, sent, isDestroyed: () => false, send: (...a: unknown[]) => void sent.push(a), once: () => undefined, on: () => undefined };
  };
  return { ipcMain, ons, handles, sender };
}

describe('T-04-35 — engine thoát giữa chừng', () => {
  it('AC-16-26: lời gọi đang chờ lúc engine thoát → lỗi mang reason engine_unavailable, như lời gọi sau đó', async () => {
    const e = deadEngine();
    const pending = e.link.call('ping', {});
    e.exit(1);
    const wire = { error: { code: 'internal', reason: ENGINE_UNAVAILABLE } };
    await expect(e.link.call('ping', {})).rejects.toMatchObject(wire);
    // Renderer phải phân biệt được "engine mất" với lỗi nội bộ của một lệnh.
    await expect(pending).rejects.toMatchObject(wire);
  });

  it('AC-16-26: engine thoát khi cửa sổ đang nghe topic → mọi cửa sổ được báo qua bridge; Thử lại / trạng thái chỉ từ aidev://app', async () => {
    const first = deadEngine();
    const sup = superviseEngine({ spawn: () => first.link, log: () => undefined });
    const ipc = fakeIpc();
    const windows = [ipc.sender(1), ipc.sender(2)];
    installBridge({
      ipcMain: ipc.ipcMain as never, engine: sup, pickFolder: vi.fn(), openSession: () => true, openProject: () => true, projectDrafts: () => 0,
      focusMain: () => true, onCommand: () => undefined, log: () => undefined,
      audit: { state: vi.fn(), rotateKey: vi.fn(), resetKey: vi.fn() }, shell: { openExternal: vi.fn(), openSessionFolder: vi.fn(), openLicenses: vi.fn() },
      connection: sup, broadcast: (channel, value) => windows.forEach((w) => w.send(channel, value)),
    });
    const trusted = { sender: windows[0], senderFrame: { url: 'aidev://app/index.html' } };
    ipc.ons.get(IPC.subscribe)?.(trusted, A);
    first.exit(1);
    await Promise.resolve();
    expect(sup.state()).toBe('failed');
    const down: EngineConnection = { state: 'down', generation: 1, cause: 'exited', restarting: true };
    for (const w of windows) expect(w.sent).toEqual([[IPC.engineState, down]]);
    expect(await ipc.handles.get(IPC.engineStateGet)?.(trusted)).toEqual({ ok: true, output: down });
    expect(await ipc.handles.get(IPC.engineRestart)?.(trusted)).toEqual({ ok: true, output: false });
    const evil = { sender: windows[1], senderFrame: { url: 'https://evil.example/' } };
    for (const ch of [IPC.engineStateGet, IPC.engineRestart]) {
      expect(await ipc.handles.get(ch)?.(evil)).toMatchObject({ ok: false, error: { code: 'unsupported', reason: 'untrusted_sender' } });
    }
    await sup.stop();
  });
});
