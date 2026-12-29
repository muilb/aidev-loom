// T-16-10: đóng cửa sổ chính / thoát / tắt máy (F16 R17–R19) và khay (R21) — logic thuần của main.
import { GLOBAL_SHORTCUTS } from '@aidev/contracts';
import { describe, expect, it, vi } from 'vitest';
import { type LifecycleDeps, type QuitChoice, createLifecycle, keyEventsFor } from '../src/main/lifecycle.ts';
import { mainStrings } from '../src/main/strings.ts';

function setup(o: { closeAction?: 'tray' | 'quit'; choice?: QuitChoice; titles?: string[]; drafts?: number; discard?: boolean } = {}) {
  const calls: string[] = [];
  const drafts = { n: o.drafts ?? 0, discard: o.discard ?? false };
  const deps: LifecycleDeps = {
    closeAction: vi.fn(async () => o.closeAction ?? 'tray'),
    activeSessions: vi.fn(async () => (o.titles ?? ['Chat A']).map((title) => ({ id: title, title, state: 'running' as const }))),
    pause: vi.fn(async () => undefined),
    showWaiting: vi.fn(async () => 'closed' as const),
    confirmQuit: vi.fn(async () => (calls.push('confirm'), o.choice ?? 'cancel')),
    drafts: () => drafts.n,
    confirmDiscard: vi.fn(async (n: number) => (calls.push(`drafts ${n}`), drafts.discard)),
    hideToTray: vi.fn(() => void calls.push('tray')),
    quit: vi.fn(() => void calls.push('quit')),
    log: () => {},
  };
  const lc = createLifecycle(deps);
  const slots = (running: number, queued: number) => lc.onSlots([{ type: 'slots', running, queued, maxParallel: 4, providers: [] }]);
  return { lc, deps, calls, slots, drafts };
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
    vi.mocked(deps.activeSessions).mockRejectedValueOnce(new Error('x'));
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

  it('T-16-10: chuỗi khay / hộp thoại có VI và JA', () => {
    expect(mainStrings('ja-JP').trayQuit).toBe('終了');
    expect(mainStrings('vi').trayQuit).toBe('Thoát');
    expect(mainStrings('en-US').quitNow).toBe('Thoát ngay');
    expect(mainStrings('vi').quitDetail(['A'], 2)).toBe('• A\n… và 2 session khác');
    expect(mainStrings('vi').trayNoticeBody(3)).toContain('3 session');
  });
});

describe('T-16-48 — bản nháp chưa lưu khi thoát (F12 R25, F16 R18)', () => {
  it('AC-12-43 (phần main): Thoát hoặc đóng cửa sổ cuối khi còn bản nháp → hỏi; Ở lại → không thoát; Bỏ thay đổi → thoát', async () => {
    for (const start of ['requestQuit', 'onMainWindowClose'] as const) {
      const t = setup({ drafts: 2 });
      void t.lc[start]();
      await settle();
      expect([t.calls, t.lc.quitting()]).toEqual([['drafts 2'], false]);
      t.drafts.discard = true;
      void t.lc[start]();
      await settle();
      expect(t.calls).toEqual(['drafts 2', 'drafts 2', 'quit']);
    }
  });

  it('còn cả session → hỏi bản nháp trước rồi tới hộp session; Ở lại → không hỏi session; Huỷ ở hộp session → lần sau hỏi lại từ đầu', async () => {
    const t = setup({ drafts: 1 });
    t.slots(1, 0);
    await t.lc.requestQuit();
    expect(t.calls).toEqual(['drafts 1']);
    t.drafts.discard = true;
    await t.lc.requestQuit();
    await t.lc.requestQuit();
    expect(t.calls.slice(1)).toEqual(['drafts 1', 'confirm', 'drafts 1', 'confirm']);
    expect(t.lc.quitting()).toBe(false);
  });

  it('thu xuống khay, tắt máy, before-quit → không hỏi về bản nháp', async () => {
    const t = setup({ drafts: 1 });
    t.slots(1, 0);
    t.lc.onMainWindowClose();
    await settle();
    expect(t.calls).toEqual(['tray']);
    t.lc.onSessionEnd();
    expect(t.calls).toEqual(['tray', 'quit']);
    const os = setup({ drafts: 1 });
    os.lc.markQuitting();
    expect([os.lc.onMainWindowClose(), os.calls]).toEqual([true, []]);
  });

  it('bấm Thoát nhiều lần khi hộp đang mở → một hộp; tắt máy lúc đang hỏi → không mở thêm hộp nào', async () => {
    const t = setup({ drafts: 1 });
    t.slots(1, 0);
    let answer: (v: boolean) => void = () => undefined;
    vi.mocked(t.deps.confirmDiscard).mockImplementation(() => new Promise((r) => (answer = r)));
    const both = [t.lc.requestQuit(), t.lc.requestQuit()];
    await settle();
    expect(t.deps.confirmDiscard).toHaveBeenCalledTimes(1);
    t.lc.onSessionEnd();
    answer(true);
    await Promise.all(both);
    expect(t.calls).toEqual(['quit']);
  });

  it('đang chờ hết bước mà có thêm bản nháp → hỏi lại trước khi thoát; Ở lại → thôi thoát, lần Thoát sau hỏi từ đầu', async () => {
    const t = setup({ choice: 'pause_then_quit', drafts: 1, discard: true });
    t.slots(1, 0);
    await t.lc.requestQuit();
    expect([t.calls, t.lc.waitingSteps()]).toEqual([['drafts 1', 'confirm'], 1]);
    t.drafts.n = 2;
    t.drafts.discard = false;
    vi.mocked(t.deps.activeSessions).mockResolvedValue([]);
    t.slots(0, 0);
    await settle();
    expect(t.calls.slice(2)).toEqual(['drafts 2']);
    expect([t.lc.quitting(), t.lc.waitingSteps()]).toEqual([false, null]);
    t.slots(0, 0);
    await settle();
    expect(t.calls).toHaveLength(3);
    t.drafts.discard = true;
    await t.lc.requestQuit();
    expect(t.calls.slice(3)).toEqual(['drafts 2', 'quit']);
  });

  it('đang chờ hết bước, bản nháp không thêm → thoát, không hỏi lần hai', async () => {
    const t = setup({ choice: 'pause_then_quit', drafts: 1, discard: true });
    t.slots(1, 0);
    await t.lc.requestQuit();
    vi.mocked(t.deps.activeSessions).mockResolvedValue([]);
    t.slots(0, 0);
    await settle();
    expect(t.calls).toEqual(['drafts 1', 'confirm', 'quit']);
  });
});
