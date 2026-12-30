// T-16-11: cửa sổ phụ cho một session (F16 R12, AC-16-11) — phía main.
import { describe, expect, it, vi } from 'vitest';
import { installBridge } from '../src/main/bridge.ts';
import { type WindowLike, createSessionWindows, sessionWindowUrl } from '../src/main/session-window.ts';
import { isAppUrl, resolveRendererFile } from '../src/main/renderer-protocol.ts';
import { IPC } from '../src/shared/ipc.ts';
import { readyConnection } from './fake-connection.ts';

const S1 = '01J0000000000000000000000A';
const S2 = '01J0000000000000000000000B';

function fakeWin() {
  const closed: (() => void)[] = [];
  const w: WindowLike & { destroyed: boolean; focused: number; restored: number; minimized: boolean; close(): void } = {
    destroyed: false,
    focused: 0,
    restored: 0,
    minimized: false,
    isDestroyed: () => w.destroyed,
    isMinimized: () => w.minimized,
    restore: () => void w.restored++,
    focus: () => void w.focused++,
    once: (_e, cb) => void closed.push(cb),
    close() {
      w.destroyed = true;
      closed.forEach((c) => c());
    },
  };
  return w;
}

describe('T-16-11 — cửa sổ phụ của session (F16 R12)', () => {
  it('AC-16-11: URL cửa sổ phụ thuộc aidev://app, cùng index.html, chế độ qua query', () => {
    const url = sessionWindowUrl(S1);
    expect(url).toBe(`aidev://app/index.html?window=session&sessionId=${S1}`);
    expect(isAppUrl(url)).toBe(true);
    expect(resolveRendererFile('C:\\r', url)).toBe(resolveRendererFile('C:\\r', 'aidev://app/index.html'));
  });

  it('AC-16-11: mở lại session đã có cửa sổ → đưa lên trước, không mở thêm; đóng rồi mở lại → cửa sổ mới', () => {
    const made: ReturnType<typeof fakeWin>[] = [];
    const create = vi.fn(() => {
      const w = fakeWin();
      made.push(w);
      return w;
    });
    const sw = createSessionWindows(create);
    expect(sw.open(S1)).toBe(true);
    expect(sw.open(S2)).toBe(true);
    const first = made[0];
    if (!first) throw new Error('thiếu cửa sổ');
    first.minimized = true;
    expect(sw.open(S1)).toBe(true);
    expect(create).toHaveBeenCalledTimes(2);
    expect(made[0]).toMatchObject({ focused: 1, restored: 1 });
    expect(sw.count()).toBe(2);
    first.close();
    expect(sw.count()).toBe(1);
    sw.open(S1);
    expect(create).toHaveBeenCalledTimes(3);
  });

  it('T-16-11: sessionId không phải ULID → không mở cửa sổ', () => {
    const create = vi.fn(() => fakeWin());
    const sw = createSessionWindows(create);
    for (const bad of ['', '../x', 'javascript:alert(1)', 42, null, `${S1}?x=1`]) expect(sw.open(bad)).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });

  it('T-16-11: IPC openSession chỉ nhận từ aidev://app', () => {
    const ons = new Map<string, (e: unknown, ...a: unknown[]) => void>();
    const openSession = vi.fn(() => true);
    const log = vi.fn();
    installBridge({
      ipcMain: { handle: () => undefined, on: (ch: string, h: never) => void ons.set(ch, h) } as never,
      engine: { call: vi.fn(), subscribe: () => () => undefined, state: () => 'ready' as const },
      pickFolder: async () => null,
      audit: { state: vi.fn(), rotateKey: vi.fn(), resetKey: vi.fn() },
      openSession,
      openProject: () => true, projectDrafts: () => 0, onCommand: () => undefined, focusMain: () => true, shell: { openExternal: vi.fn(), openSessionFolder: vi.fn(), openLicenses: vi.fn() },
      connection: readyConnection, broadcast: () => undefined,
      log,
    });
    ons.get(IPC.openSession)?.({ sender: { id: 1 }, senderFrame: { url: 'https://evil.example/' } }, S1);
    expect(openSession).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('bridge:untrusted-sender', { channel: IPC.openSession });
    ons.get(IPC.openSession)?.({ sender: { id: 1 }, senderFrame: { url: 'aidev://app/index.html' } }, S1);
    expect(openSession).toHaveBeenCalledWith(S1);
  });
});
