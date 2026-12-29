// T-16-25: "Dừng ở ranh giới bước rồi thoát" (F16 R18, AC-16-13 phần desktop) — luồng thuần của lifecycle.ts, danh sách
// session đang chạy, và ánh xạ nút của hộp thoại gốc. `electron` là bản giả: không hộp thoại thật nào hiện.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type ActiveSession, listActiveSessions } from '../src/main/active-sessions.ts';
import { type LifecycleDeps, type QuitChoice, createLifecycle } from '../src/main/lifecycle.ts';
import { askDiscard, askQuit, showWaiting } from '../src/main/quit-dialog.ts';
import { mainStrings } from '../src/main/strings.ts';

const showMessageBox = vi.hoisted(() => vi.fn());
vi.mock('electron', () => ({ dialog: { showMessageBox } }));

const settle = () => new Promise((r) => setTimeout(r, 0));

/** Engine giả: `running` chỉ thành `paused` khi test gọi `finishStep`; `queued` thành `paused` ngay (hợp đồng T-03-06). */
function setup(initial: Record<string, 'running' | 'queued'>, choice: QuitChoice = 'pause_then_quit') {
  const state = new Map<string, string>(Object.entries(initial));
  const asked = new Set<string>();
  const calls: string[] = [];
  const box: { answer?: (r: 'quit_now' | 'closed') => void; signal?: AbortSignal; steps: number[] } = { steps: [] };
  const count = (s: string) => [...state.values()].filter((x) => x === s).length;
  const push = () => lc.onSlots([{ type: 'slots', running: count('running'), queued: count('queued'), maxParallel: 2, providers: [] }]);
  const deps = {
    closeAction: vi.fn(async () => 'quit' as const),
    activeSessions: vi.fn(async (): Promise<ActiveSession[]> =>
      [...state].flatMap(([id, s]) => (s === 'running' || s === 'queued' ? [{ id, title: `T ${id}`, state: s }] : []))),
    pause: vi.fn(async (id: string) => {
      calls.push(`pause ${id}`);
      if (state.get(id) === 'queued') {
        state.set(id, 'paused');
        push();
      } else asked.add(id);
    }),
    confirmQuit: vi.fn(async () => choice),
    showWaiting: vi.fn((steps: number, signal: AbortSignal) => {
      box.steps.push(steps);
      box.signal = signal;
      return new Promise<'quit_now' | 'closed'>((r) => {
        box.answer = r;
        signal.addEventListener('abort', () => r('closed'));
      });
    }),
    drafts: () => 0,
    confirmDiscard: vi.fn(async () => true),
    hideToTray: vi.fn(),
    quit: vi.fn(() => void calls.push('quit')),
    log: vi.fn(),
  } satisfies LifecycleDeps;
  const lc = createLifecycle(deps);
  push();
  return {
    lc, deps, calls, box, state, push,
    finishStep(id: string) {
      state.set(id, asked.has(id) ? 'paused' : 'running');
      push();
    },
    reasons: () => deps.log.mock.calls.filter((c: unknown[]) => c[0] === 'lifecycle:quit').map((c: unknown[]) => (c[1] as { reason: string }).reason),
  };
}

describe('T-16-25 — Dừng ở ranh giới bước rồi thoát (F16 R18)', () => {
  it('AC-16-13: hai session running → pause cả hai, chờ hết bước của cả hai rồi mới thoát; hộp chờ tự đóng', async () => {
    const t = setup({ A: 'running', B: 'running' });
    await t.lc.requestQuit();
    expect(t.calls).toEqual(['pause A', 'pause B']);
    expect(t.box.steps).toEqual([2]);
    expect(t.lc.waitingSteps()).toBe(2);
    t.finishStep('A');
    await settle();
    expect(t.deps.quit).not.toHaveBeenCalled();
    expect(t.lc.waitingSteps()).toBe(1);
    t.finishStep('B');
    await settle();
    expect(t.reasons()).toEqual(['paused']);
    expect([...t.state.values()]).toEqual(['paused', 'paused']);
    expect(t.box.signal?.aborted).toBe(true);
    expect(t.lc.waitingSteps()).toBeNull();
    expect(t.lc.onMainWindowClose()).toBe(true);
  });

  it('AC-16-13: queued được pause trước running (slot vừa nhả không cấp cho session sắp dừng)', async () => {
    const t = setup({ A: 'running', Q1: 'queued', Q2: 'queued' });
    await t.lc.requestQuit();
    expect(t.calls.slice(0, 3)).toEqual(['pause Q1', 'pause Q2', 'pause A']);
    expect(t.state.get('Q1')).toBe('paused');
    expect(t.box.steps).toEqual([1]);
  });

  it('T-16-25: chỉ có session queued → pause hết rồi thoát ngay, không hiện hộp chờ', async () => {
    const t = setup({ Q1: 'queued', Q2: 'queued' });
    await t.lc.requestQuit();
    await settle();
    expect(t.reasons()).toEqual(['paused']);
    expect(t.deps.showWaiting).not.toHaveBeenCalled();
  });

  it('T-16-25: session mới vào hàng trong lúc chờ cũng bị pause', async () => {
    const t = setup({ A: 'running' });
    await t.lc.requestQuit();
    t.state.set('N', 'queued');
    t.push();
    await settle();
    expect(t.state.get('N')).toBe('paused');
    t.finishStep('A');
    await settle();
    expect(t.reasons()).toEqual(['paused']);
  });

  it('T-16-25: queued được cấp slot đúng lúc pause (lỗi conflict) → chưa thoát, lượt sau pause lại như running', async () => {
    const t = setup({ Q: 'queued' });
    t.deps.pause.mockImplementationOnce(async (id) => {
      t.state.set(id, 'running'); // push của lần cấp slot chưa tới main
      throw new Error('conflict');
    });
    await t.lc.requestQuit();
    expect(t.deps.quit).not.toHaveBeenCalled();
    t.push();
    await settle();
    expect(t.calls).toEqual(['pause Q']);
    t.finishStep('Q');
    await settle();
    expect(t.state.get('Q')).toBe('paused');
    expect(t.reasons()).toEqual(['paused']);
  });

  it('T-16-25: danh sách đã hết running nhưng push slots còn báo running → chờ push rồi mới thoát', async () => {
    const t = setup({ A: 'running' });
    await t.lc.requestQuit();
    t.deps.activeSessions.mockResolvedValueOnce([]);
    t.push();
    await settle();
    expect(t.deps.quit).not.toHaveBeenCalled();
  });

  it('T-16-25: push tới giữa lúc đang pause → chạy thêm một lượt, không bỏ sót session mới', async () => {
    const t = setup({ A: 'running' });
    let release = (): void => {};
    t.deps.pause.mockImplementationOnce(() => new Promise<void>((r) => (release = r)));
    const p = t.lc.requestQuit();
    await settle();
    t.state.set('N', 'queued');
    t.push();
    release();
    await p;
    expect(t.state.get('N')).toBe('paused');
  });

  it('T-16-25: tắt máy giữa lúc đang pause → không pause tiếp các session còn lại', async () => {
    const t = setup({ A: 'running', B: 'running' });
    t.deps.pause.mockImplementationOnce(async () => t.lc.onSessionEnd());
    await t.lc.requestQuit();
    expect(t.calls).toEqual(['quit']);
    expect(t.deps.pause).toHaveBeenCalledOnce();
  });

  it('T-16-25: chỉ có queued mà không đọc được danh sách → không coi là đã xong', async () => {
    const t = setup({ Q: 'queued' });
    t.deps.activeSessions.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('engine bận'));
    await t.lc.requestQuit();
    expect(t.deps.quit).not.toHaveBeenCalled();
    expect(t.deps.showWaiting).toHaveBeenCalledOnce();
  });

  it('T-16-25: pause lỗi một session → vẫn pause các session khác, ghi log', async () => {
    const t = setup({ A: 'running', B: 'running' });
    t.deps.pause.mockRejectedValueOnce(new Error('hỏng'));
    await t.lc.requestQuit();
    expect(t.calls).toEqual(['pause B']);
    expect(t.deps.log).toHaveBeenCalledWith('lifecycle:error', { what: 'pause', message: 'hỏng' });
    expect(t.deps.showWaiting).toHaveBeenCalledOnce();
  });

  it('T-16-25: không đọc được danh sách → không thoát lặng lẽ, vẫn hiện hộp chờ có Thoát ngay; push sau đọc lại', async () => {
    const t = setup({ A: 'running' });
    t.deps.activeSessions.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('engine bận'));
    await t.lc.requestQuit();
    expect(t.deps.quit).not.toHaveBeenCalled();
    expect(t.box.steps).toEqual([1]);
    t.push();
    await settle();
    expect(t.calls).toEqual(['pause A']);
  });

  it('T-16-25: Thoát ngay trong lúc chờ → thoát ngay', async () => {
    const t = setup({ A: 'running' });
    await t.lc.requestQuit();
    t.box.answer?.('quit_now');
    await settle();
    expect(t.reasons()).toEqual(['quit_now']);
  });

  it('T-16-25: ẩn hộp chờ → vẫn chờ; Thoát hoặc ✕ lần nữa hiện lại hộp chờ, không hỏi lại, không thu xuống khay', async () => {
    const t = setup({ A: 'running' });
    await t.lc.requestQuit();
    await t.lc.requestQuit(); // hộp đang mở: không mở thêm
    expect(t.deps.showWaiting).toHaveBeenCalledTimes(1);
    t.box.answer?.('closed');
    await settle();
    expect(t.deps.quit).not.toHaveBeenCalled();
    expect(t.lc.onMainWindowClose()).toBe(false);
    await settle();
    expect(t.deps.showWaiting).toHaveBeenCalledTimes(2);
    expect(t.deps.confirmQuit).toHaveBeenCalledOnce();
    expect(t.deps.closeAction).not.toHaveBeenCalled();
    t.finishStep('A');
    await settle();
    expect(t.reasons()).toEqual(['paused']);
  });

  it('AC-16-16: tắt máy trong lúc chờ → thoát ngay, đóng hộp chờ; before-quit từ nơi khác cũng đóng hộp', async () => {
    const a = setup({ A: 'running' });
    await a.lc.requestQuit();
    a.lc.onSessionEnd();
    expect(a.reasons()).toEqual(['session_end']);
    expect(a.box.signal?.aborted).toBe(true);
    const b = setup({ A: 'running' });
    await b.lc.requestQuit();
    b.lc.markQuitting();
    expect(b.box.signal?.aborted).toBe(true);
    b.finishStep('A');
    await settle();
    expect(b.deps.quit).not.toHaveBeenCalled();
  });

  it('T-16-25: tắt máy khi hộp xác nhận đang mở → chọn Dừng sau đó không pause gì', async () => {
    const t = setup({ A: 'running' });
    let answer: (c: QuitChoice) => void = () => {};
    t.deps.confirmQuit.mockImplementationOnce(() => new Promise((r) => (answer = r)));
    const p = t.lc.requestQuit();
    await settle();
    void t.lc.requestQuit(); // bấm Thoát lần hai: không mở hộp xác nhận thứ hai
    await settle();
    expect(t.deps.confirmQuit).toHaveBeenCalledOnce();
    t.lc.onSessionEnd();
    answer('pause_then_quit');
    await p;
    expect(t.deps.pause).not.toHaveBeenCalled();
    expect(t.reasons()).toEqual(['session_end']);
  });

  it('T-16-25: Huỷ → không pause, không thoát', async () => {
    const t = setup({ A: 'running', Q: 'queued' }, 'cancel');
    await t.lc.requestQuit();
    expect(t.calls).toEqual([]);
    expect(t.lc.waitingSteps()).toBeNull();
  });
});

describe('T-16-25 — danh sách session đang chạy', () => {
  const node = (id: string, state: string, children?: object[]) => ({ id, title: `T ${id}`, state, ...(children ? { children } : {}) });

  it('T-16-25: đọc hết trang của mọi thư mục, session con, và chat; bỏ trạng thái khác', async () => {
    const call = vi.fn(async (name: string, input: { projectId?: string | null; cursor?: string }) => {
      if (name === 'chat.list') {
        return input.cursor
          ? { items: [node('C2', 'queued')], nextCursor: null }
          : { items: [node('C1', 'running'), node('C0', 'waiting')], nextCursor: 'c' };
      }
      if (input.projectId === 'P') return { chats: 0, loose: { roots: [], nextCursor: null }, projects: [{ project: { id: 'P' }, roots: [node('P2', 'queued')], nextCursor: null }] };
      if (input.projectId === null) return { chats: 0, loose: { roots: [node('L2', 'running')], nextCursor: null }, projects: [] };
      return {
        chats: 2,
        loose: { roots: [node('L1', 'running')], nextCursor: 'l' },
        projects: [{ project: { id: 'P' }, roots: [node('P1', 'waiting', [node('K', 'running')])], nextCursor: 'p' }],
      };
    });
    const list = await listActiveSessions({ call } as never);
    expect(list.map((s) => `${s.id}:${s.state}`).sort()).toEqual(['C1:running', 'C2:queued', 'K:running', 'L1:running', 'L2:running', 'P2:queued']);
    expect(call.mock.calls.filter((c) => c[0] === 'session.tree').every((c) => (c[1] as { filter?: string }).filter === 'running')).toBe(true);
  });
});

describe('T-16-25 — hộp thoại gốc', () => {
  const vi_ = mainStrings('vi');
  beforeEach(() => void showMessageBox.mockReset());

  it('AC-16-13: hộp Thoát có 3 nút; Enter, Esc, ✕ = Huỷ', async () => {
    const active = { running: 1, queued: 1 };
    for (const [response, choice] of [[0, 'pause_then_quit'], [1, 'quit_now'], [2, 'cancel'], [9, 'cancel']] as const) {
      showMessageBox.mockResolvedValueOnce({ response });
      expect(await askQuit(null, vi_, active, ['A'])).toBe(choice);
    }
    expect(showMessageBox.mock.calls[0]?.[0]).toMatchObject({
      buttons: ['Dừng ở ranh giới bước rồi thoát', 'Thoát ngay', 'Huỷ'], defaultId: 2, cancelId: 2, detail: '• A',
    });
  });

  it('T-16-48, hộp bản nháp: Enter và Esc đều là "Ở lại"; chữ theo ngôn ngữ, tiêu đề theo lý do', async () => {
    showMessageBox.mockResolvedValueOnce({ response: 0 }).mockResolvedValueOnce({ response: 1 });
    expect(await askDiscard(null, mainStrings('vi'), 2, 'quit')).toBe(true);
    expect(await askDiscard(null, mainStrings('ja'), 1, 'close')).toBe(false);
    const [vi_, ja] = showMessageBox.mock.calls.map((c) => c[0] as Electron.MessageBoxOptions);
    expect(vi_).toMatchObject({ title: 'Thoát aidev', message: 'Có 2 nhóm cài đặt đang sửa mà chưa lưu.', buttons: ['Bỏ thay đổi', 'Ở lại'], defaultId: 1, cancelId: 1 });
    expect(ja).toMatchObject({ title: 'ウィンドウを閉じる', buttons: ['変更を破棄', '編集に戻る'] });
  });

  it('T-16-25: hộp chờ hiện số bước, Thoát ngay không phải nút mặc định; đóng bằng signal không bị hiểu là Thoát ngay', async () => {
    const ac = new AbortController();
    showMessageBox.mockResolvedValueOnce({ response: 0 }).mockResolvedValueOnce({ response: 1 });
    expect(await showWaiting(null, vi_, 2, ac.signal)).toBe('quit_now');
    expect(await showWaiting(null, vi_, 2, ac.signal)).toBe('closed');
    expect(showMessageBox.mock.calls[0]?.[0]).toMatchObject({
      message: 'Đang chờ 2 bước kết thúc…', buttons: ['Thoát ngay', 'Ẩn'], defaultId: 1, cancelId: 1, signal: ac.signal,
    });
    ac.abort();
    showMessageBox.mockResolvedValueOnce({ response: 0 });
    expect(await showWaiting(null, vi_, 2, ac.signal)).toBe('closed');
  });

  it('T-16-25: chuỗi JA của hai hộp', () => {
    const ja = mainStrings('ja');
    expect(ja.quitPause).toBe('ステップの区切りで停止して終了');
    expect(ja.quitWaiting(2)).toBe('2 件のステップの完了を待っています…');
    expect(ja.quitMessage(3)).toContain(ja.quitPause);
  });
});
