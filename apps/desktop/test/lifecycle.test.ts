// T-16-10: đóng cửa sổ chính / thoát / tắt máy (F16 R17–R19) và khay (R21) — logic thuần của main.
import { GLOBAL_SHORTCUTS, type SessionNode } from '@aidev/contracts';
import { describe, expect, it, vi } from 'vitest';
import { type LifecycleDeps, type QuitChoice, createLifecycle, keyEventsFor, titlesOf } from '../src/main/lifecycle.ts';
import { mainStrings } from '../src/main/strings.ts';

function setup(o: { closeAction?: 'tray' | 'quit'; choice?: QuitChoice; titles?: string[] } = {}) {
  const calls: string[] = [];
  const deps: LifecycleDeps = {
    closeAction: vi.fn(async () => o.closeAction ?? 'tray'),
    runningTitles: vi.fn(async () => o.titles ?? ['Chat A']),
    confirmQuit: vi.fn(async () => (calls.push('confirm'), o.choice ?? 'cancel')),
    hideToTray: vi.fn(() => void calls.push('tray')),
    quit: vi.fn(() => void calls.push('quit')),
    log: () => {},
  };
  const lc = createLifecycle(deps);
  const slots = (running: number, queued: number) => lc.onSlots([{ type: 'slots', running, queued, maxParallel: 4, providers: [] }]);
  return { lc, deps, calls, slots };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('T-16-10 — đóng cửa sổ chính (F16 R17)', () => {
  it('AC-16-15: không còn session running / queued → đóng cửa sổ thoát app, không hỏi', async () => {
    const { lc, calls, deps } = setup();
    expect(lc.onMainWindowClose()).toBe(false);
    await settle();
    expect(calls).toEqual(['quit']);
    expect(deps.confirmQuit).not.toHaveBeenCalled();
    expect(lc.quitting()).toBe(true);
    expect(lc.onMainWindowClose()).toBe(true);
  });

  it('AC-16-12: còn session running → thu xuống khay, engine chạy tiếp (không thoát)', async () => {
    const { lc, calls, deps, slots } = setup();
    slots(1, 0);
    expect(lc.onMainWindowClose()).toBe(false);
    await settle();
    expect(calls).toEqual(['tray']);
    expect(deps.hideToTray).toHaveBeenCalledWith({ running: 1, queued: 0 });
    expect(lc.quitting()).toBe(false);
  });

  it('T-16-10: chỉ có session queued cũng thu xuống khay; push slots mới nhất thắng', async () => {
    const { lc, calls, slots } = setup();
    slots(2, 0);
    lc.onSlots([
      { type: 'slots', running: 3, queued: 0, maxParallel: 4, providers: [] },
      { type: 'slots', running: 0, queued: 1, maxParallel: 4, providers: [] },
    ]);
    expect(lc.active()).toEqual({ running: 0, queued: 1 });
    lc.onMainWindowClose();
    await settle();
    expect(calls).toEqual(['tray']);
  });

  it('T-16-10: closeAction "quit" → hộp xác nhận R18; Huỷ → không thoát; Thoát ngay → thoát', async () => {
    const a = setup({ closeAction: 'quit', choice: 'cancel' });
    a.slots(1, 0);
    a.lc.onMainWindowClose();
    await settle();
    await settle();
    expect(a.calls).toEqual(['confirm']);
    const b = setup({ closeAction: 'quit', choice: 'quit_now' });
    b.slots(1, 2);
    b.lc.onMainWindowClose();
    await settle();
    await settle();
    expect(b.calls).toEqual(['confirm', 'quit']);
    expect(b.deps.confirmQuit).toHaveBeenCalledWith({ running: 1, queued: 2 }, ['Chat A']);
  });

  it('T-16-10: lỗi đọc settings → mặc định khay (không dừng session ngoài ý muốn)', async () => {
    const { lc, calls, deps, slots } = setup();
    vi.mocked(deps.closeAction).mockRejectedValueOnce(new Error('engine chưa sẵn sàng'));
    slots(1, 0);
    lc.onMainWindowClose();
    await settle();
    expect(calls).toEqual(['tray']);
  });

  it('T-16-10: bấm ✕ nhiều lần khi đang quyết → chỉ xử lý một lần', async () => {
    const { lc, calls, slots } = setup();
    slots(1, 0);
    lc.onMainWindowClose();
    lc.onMainWindowClose();
    await settle();
    expect(calls).toEqual(['tray']);
  });
});

describe('T-16-10 — Thoát (R18) và tắt máy (R19)', () => {
  it('T-16-10: menu khay › Thoát khi không còn session → thoát ngay; còn → hỏi (Thoát ngay / Huỷ)', async () => {
    const idle = setup();
    await idle.lc.requestQuit();
    expect(idle.calls).toEqual(['quit']);
    const busy = setup({ choice: 'quit_now', titles: [] });
    busy.slots(1, 0);
    await busy.lc.requestQuit();
    expect(busy.calls).toEqual(['confirm', 'quit']);
  });

  it('T-16-10: không lấy được tiêu đề session → vẫn hỏi với danh sách rỗng', async () => {
    const { lc, deps, slots } = setup();
    vi.mocked(deps.runningTitles).mockRejectedValueOnce(new Error('x'));
    slots(1, 0);
    await lc.requestQuit();
    expect(deps.confirmQuit).toHaveBeenCalledWith({ running: 1, queued: 0 }, []);
  });

  it('AC-16-16: session-end (tắt máy) khi có session running → thoát ngay, KHÔNG hỏi', () => {
    const { lc, calls, deps, slots } = setup();
    slots(2, 1);
    lc.onSessionEnd();
    expect(calls).toEqual(['quit']);
    expect(deps.confirmQuit).not.toHaveBeenCalled();
    lc.onSessionEnd();
    expect(calls).toEqual(['quit']);
  });

  it('T-16-10: before-quit từ nguồn khác → mọi close được phép', () => {
    const { lc } = setup();
    lc.markQuitting();
    expect(lc.onMainWindowClose()).toBe(true);
  });
});

describe('T-16-10 — khay (R21)', () => {
  it('T-16-10: menu khay dùng phím tắt của contracts/shortcuts.ts (Session mới, Cần bạn)', () => {
    const keys = (id: string) => GLOBAL_SHORTCUTS.find((s) => s.id === id)?.keys ?? '';
    expect(keyEventsFor(keys('session.new'))).toEqual({ keyCode: 'N', modifiers: ['control'] });
    expect(keyEventsFor(keys('screen.needsYou'))).toEqual({ keyCode: 'U', modifiers: ['control', 'shift'] });
  });

  it('T-16-10: tiêu đề session đang chạy lấy từ mọi thư mục của session.tree', () => {
    const node = (title: string) => ({ title }) as SessionNode;
    expect(titlesOf({ loose: { roots: [node('A')] }, projects: [{ roots: [node('B'), node('C')] }] })).toEqual(['A', 'B', 'C']);
  });

  it('T-16-10: chuỗi khay / hộp thoại có VI và JA', () => {
    expect(mainStrings('ja-JP').trayQuit).toBe('終了');
    expect(mainStrings('vi').trayQuit).toBe('Thoát');
    expect(mainStrings('en-US').quitNow).toBe('Thoát ngay');
    expect(mainStrings('vi').quitDetail(['A'], 2)).toBe('• A\n… và 2 session khác');
    expect(mainStrings('vi').trayNoticeBody(3)).toContain('3 session');
  });
});
