// T-16-11 (F16 R7, R8, R12): cửa sổ phụ → đưa cửa sổ chính lên trước và mở đúng nơi.
import { describe, expect, it, vi } from 'vitest';
import { installBridge } from '../src/main/bridge.ts';
import { type MainWindowLike, focusMainWindow, parseNavigateTarget } from '../src/main/focus-main.ts';
import { IPC } from '../src/shared/ipc.ts';
import { readyConnection } from './fake-connection.ts';

const S1 = '01J0000000000000000000000A';

function fakeMain(minimized = false) {
  const calls: string[] = [];
  const sent: unknown[][] = [];
  const w: MainWindowLike & { destroyed: boolean } = {
    destroyed: false,
    isDestroyed: () => w.destroyed,
    isMinimized: () => minimized,
    restore: () => void calls.push('restore'),
    show: () => void calls.push('show'),
    focus: () => void calls.push('focus'),
    webContents: { send: (...a: unknown[]) => void sent.push(a), isDestroyed: () => false },
  };
  return { w, calls, sent };
}

describe('T-16-11 — focusMain (F16 R7/R8)', () => {
  it('AC-16-11: target hợp lệ được giữ nguyên; không target → chỉ focus', () => {
    expect(parseNavigateTarget(undefined)).toBeUndefined();
    expect(parseNavigateTarget(null)).toBeUndefined();
    expect(parseNavigateTarget({ screen: 'sessions' })).toEqual({ screen: 'sessions' });
    for (const location of [S1, 'security', 'proj_1-a', 'x'.repeat(64)]) {
      expect(parseNavigateTarget({ screen: 'sessions', location })).toEqual({ screen: 'sessions', location });
    }
  });

  it('T-16-11: target sai dạng → null (main bỏ qua cả lệnh)', () => {
    const bad: unknown[] = [
      'sessions',
      [],
      { screen: 'Sessions' },
      { screen: '../x' },
      { screen: 'a'.repeat(40) },
      { screen: 'sessions', extra: 1 },
      { screen: 'sessions', location: [] },
      { screen: 'sessions', location: { sessionId: S1 } },
      { screen: 'sessions', location: 42 },
      { screen: 'sessions', location: null },
      { screen: 'sessions', location: '' },
      { screen: 'sessions', location: '../x' },
      { screen: 'sessions', location: `${S1}?x=1` },
      { screen: 'sessions', location: 'x'.repeat(65) },
    ];
    for (const b of bad) expect(parseNavigateTarget(b)).toBeNull();
  });

  it('T-16-33 (F16 R11): target kèm thẻ approval / provider và projectId được giữ nguyên', () => {
    const P1 = '01J0000000000000000000000P';
    const full = { screen: 'sessions', location: S1, target: { kind: 'approval', id: S1 }, projectId: P1 };
    expect(parseNavigateTarget(full)).toEqual(full);
    expect(parseNavigateTarget({ screen: 'settings', location: 'agent', target: { kind: 'provider', id: 'codex' } }))
      .toEqual({ screen: 'settings', location: 'agent', target: { kind: 'provider', id: 'codex' } });
    const card = { screen: 'board', location: S1, target: { kind: 'card', id: S1 }, projectId: P1 };
    expect(parseNavigateTarget(card)).toEqual(card);
    const draft = { screen: 'workflows', location: S1, target: { kind: 'draft', id: `${S1}-3` }, projectId: P1 };
    expect(parseNavigateTarget(draft)).toEqual(draft);
    expect(parseNavigateTarget({ screen: 'sessions', projectId: P1 })).toEqual({ screen: 'sessions', projectId: P1 });
  });

  it('T-16-33: thẻ / projectId sai dạng → null (main bỏ qua cả lệnh)', () => {
    const bad: unknown[] = [
      { screen: 'sessions', location: S1, target: null },
      { screen: 'sessions', location: S1, target: 'approval' },
      { screen: 'sessions', location: S1, target: [] },
      { screen: 'sessions', location: S1, target: { kind: 'session', id: S1 } },
      { screen: 'sessions', location: S1, target: { kind: 'approval' } },
      { screen: 'sessions', location: S1, target: { kind: 'approval', id: '../x' } },
      { screen: 'sessions', location: S1, target: { kind: 'approval', id: S1, extra: 1 } },
      { screen: 'sessions', location: S1, projectId: null },
      { screen: 'sessions', location: S1, projectId: '' },
      { screen: 'sessions', location: S1, projectId: 'x'.repeat(65) },
    ];
    for (const b of bad) expect(parseNavigateTarget(b)).toBeNull();
  });

  it('AC-16-11: cửa sổ chính thu nhỏ → restore, show, focus rồi gửi aidev:navigate', () => {
    const { w, calls, sent } = fakeMain(true);
    const target = { screen: 'sessions', location: S1 };
    expect(focusMainWindow(w, target, IPC.navigate)).toBe(true);
    expect(calls).toEqual(['restore', 'show', 'focus']);
    expect(sent).toEqual([[IPC.navigate, target]]);
  });

  it('T-16-11: không target → focus, không gửi điều hướng; target sai / không có cửa sổ → false, không làm gì', () => {
    const a = fakeMain();
    expect(focusMainWindow(a.w, undefined, IPC.navigate)).toBe(true);
    expect(a.calls).toEqual(['show', 'focus']);
    expect(a.sent).toEqual([]);
    const b = fakeMain();
    expect(focusMainWindow(b.w, { screen: '../x' }, IPC.navigate)).toBe(false);
    expect(b.calls).toEqual([]);
    expect(focusMainWindow(null, { screen: 'sessions' }, IPC.navigate)).toBe(false);
    b.w.destroyed = true;
    expect(focusMainWindow(b.w, { screen: 'sessions' }, IPC.navigate)).toBe(false);
  });

  it('T-16-11: IPC focusMain chỉ nhận từ aidev://app; bị từ chối thì ghi log', () => {
    const ons = new Map<string, (e: unknown, ...a: unknown[]) => void>();
    const focusMain = vi.fn((t: unknown) => t !== 'bad');
    const log = vi.fn();
    installBridge({
      ipcMain: { handle: () => undefined, on: (ch: string, h: never) => void ons.set(ch, h) } as never,
      engine: { call: vi.fn(), subscribe: () => () => undefined, state: () => 'ready' as const },
      pickFolder: async () => null,
      audit: { state: vi.fn(), rotateKey: vi.fn(), resetKey: vi.fn() },
      openSession: () => true, shell: { openExternal: vi.fn(), openSessionFolder: vi.fn(), openLicenses: vi.fn() },
      openProject: () => true, projectDrafts: () => 0, onCommand: () => undefined, focusMain,
      connection: readyConnection, broadcast: () => undefined,
      log,
    });
    const h = ons.get(IPC.focusMain);
    h?.({ sender: { id: 1 }, senderFrame: { url: 'https://evil.example/' } }, { screen: 'sessions' });
    expect(focusMain).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('bridge:untrusted-sender', { channel: IPC.focusMain });
    h?.({ sender: { id: 1 }, senderFrame: { url: `aidev://app/index.html?window=session&sessionId=${S1}` } }, { screen: 'sessions' });
    expect(focusMain).toHaveBeenCalledWith({ screen: 'sessions' });
  });
});
