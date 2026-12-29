// @vitest-environment jsdom
// T-16-22: `Ctrl+Shift+N` mở việc "Cần bạn" cũ nhất (AC-16-04 phần phím, F16 R13) và đích tạm `useScreenTarget`.
import type { ApprovalSummary } from '@aidev/contracts';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/app/App.tsx';
import { createFakeEngine } from '../../src/dev/fake-engine.ts';
import { createQueryClient } from '../../src/engine/query-client.ts';
import { createI18n } from '../../src/i18n/i18n.ts';
import { getScreen } from '../../src/screens/registry.ts';
import { useScreenLocation, useScreenTarget, useShell, type ShellApi } from '../../src/shell/context.tsx';
import type { ShellState } from '../../src/shell/layout-state.ts';
import { installDomStubs, renderShellApp } from './helpers.tsx';

const id = (n: number) => `01JBZ8Q3W5V6X7Y8Z9A0B1C${String(n).padStart(3, '0')}`;
const S1 = id(1);
const S2 = id(2);
const A1 = id(11);
const A2 = id(12);
const P1 = id(21);

const approval = (a: string, sessionId: string, projectId: string | null = P1): ApprovalSummary => ({
  id: a, sessionId, sessionTitle: 'Thêm validate', projectId, kind: 'changes', title: 'Duyệt', createdAt: 1_760_000_000_000, expiresAt: null,
});

let shell: ShellApi;
const ran = vi.fn();

function Card({ approvalId }: { approvalId: string }) {
  const ref = useRef<HTMLElement>(null);
  useScreenTarget('approval', approvalId, () => {
    ran(approvalId);
    ref.current?.focus();
  });
  return <section ref={ref} tabIndex={0} aria-label={approvalId} />;
}

/** Màn Sessions thử: hai thẻ của session đang mở; `late` = thẻ chỉ gắn sau khi bấm nút (dữ liệu về muộn). */
let late = false;
function SessionsProbe() {
  const [loc] = useScreenLocation();
  shell = useShell();
  const [loaded, setLoaded] = useState(!late);
  return (
    <>
      <output aria-label="open">{loc ?? 'empty'}</output>
      <button type="button" onClick={() => setLoaded(true)}>load</button>
      {loc !== null && loaded && [A1, A2].map((a) => <Card key={a} approvalId={a} />)}
    </>
  );
}
/** Cùng thẻ ở màn khác: đích của màn Sessions không chạy ở đây. */
const NeedsYouProbe = () => <Card approvalId={A1} />;

const originals = new Map<string, unknown>();
const swap = (screenId: 'sessions' | 'needsYou', c: unknown): void => {
  const def = getScreen(screenId) as { component: unknown };
  if (!originals.has(screenId)) originals.set(screenId, def.component);
  def.component = c;
};

beforeAll(installDomStubs);
beforeEach(() => {
  ran.mockClear();
  late = false;
  swap('sessions', SessionsProbe);
  swap('needsYou', NeedsYouProbe);
});
afterEach(() => {
  cleanup();
  for (const [k, c] of originals) (getScreen(k as 'sessions') as { component: unknown }).component = c;
  delete (globalThis as { aidev?: unknown }).aidev;
});

const KEYS = '{Control>}{Shift>}N{/Shift}{/Control}';
const activeIcon = () => screen.getByRole('navigation').querySelector('[aria-current="page"]')?.getAttribute('data-screen');
const open = () => screen.getByRole('status', { name: 'open' }).textContent;
const focused = () => document.activeElement?.getAttribute('aria-label');

function engineWith(items: ApprovalSummary[]) {
  const engine = createFakeEngine({ handlers: { 'approvals.pending': (i) => ({ items: items.slice(0, i.limit), nextCursor: null }) } });
  const reads = () => engine.calls.filter((c) => c.name === 'approvals.pending').map((c) => c.input);
  return { engine, reads };
}

describe('AC-16-04: Ctrl+Shift+N mở việc Cần bạn cũ nhất', () => {
  it('mở session của mục đầu, chọn project của nó, thẻ đúng nhận focus một lần; bấm lại thì focus lại', async () => {
    const { engine, reads } = engineWith([approval(A2, S2), approval(A1, S1)]);
    const states: ShellState[] = [];
    await renderShellApp('vi', { engine });
    const user = userEvent.setup();
    act(() => shell.setExtra({ sessions: { view: 'chats' } }));
    await user.keyboard('{Control>}5{/Control}');
    await user.keyboard(KEYS);
    await waitFor(() => expect(focused()).toBe(A2));
    expect(shell.state.extras.sessions?.view).toBe('session');
    states.push(shell.state);
    expect(reads()).toEqual([{ limit: 1 }]);
    expect(activeIcon()).toBe('sessions');
    expect(open()).toBe(S2);
    expect(shell.selectedProjectId).toBe(P1);
    expect(ran.mock.calls).toEqual([[A2]]);
    expect(shell.target).toBeNull();
    // R9, R10: đích không vào lịch sử hay trạng thái được lưu.
    expect(shell.state.history.entries.at(-1)).toEqual({ screen: 'sessions', objectId: S2 });
    expect(JSON.stringify(states)).not.toContain(A2);

    screen.getByRole('button', { name: 'load' }).focus();
    await user.keyboard(KEYS);
    await waitFor(() => expect(focused()).toBe(A2));
    expect(ran).toHaveBeenCalledTimes(2);
  });

  it('session không project → giữ project đang chọn', async () => {
    const { engine } = engineWith([approval(A1, S1, null)]);
    await renderShellApp('vi', { engine });
    act(() => shell.selectProject(P1));
    await userEvent.setup().keyboard(KEYS);
    await waitFor(() => expect(open()).toBe(S1));
    expect(shell.selectedProjectId).toBe(P1);
  });

  it.each([
    ['không có việc chờ', () => engineWith([]).engine],
    ['đọc lỗi', () => createFakeEngine({ handlers: { 'approvals.pending': () => { throw new Error('hỏng'); } } })],
  ])('%s → mở màn Cần bạn', async (_name, make) => {
    await renderShellApp('vi', { engine: make() });
    await userEvent.setup().keyboard(KEYS);
    await waitFor(() => expect(activeIcon()).toBe('needsYou'));
    expect(ran).not.toHaveBeenCalled();
  });

  it('bấm liên tiếp khi chưa có trả lời → đọc một lần; lỗi xong bấm lại được', async () => {
    const { engine, reads } = engineWith([approval(A1, S1)]);
    let release = (): void => {};
    engine.handle('approvals.pending', () => new Promise((_ok, fail) => { release = () => fail(new Error('hỏng')); }));
    await renderShellApp('vi', { engine });
    const user = userEvent.setup();
    await user.keyboard(KEYS + KEYS + KEYS);
    await waitFor(() => expect(reads()).toHaveLength(1));
    release();
    await waitFor(() => expect(activeIcon()).toBe('needsYou'));
    await user.keyboard(KEYS);
    await waitFor(() => expect(reads()).toHaveLength(2));
  });

  it('người dùng sang màn khác khi đang chờ trả lời → không kéo về', async () => {
    const { engine } = engineWith([]);
    let release = (): void => {};
    engine.handle('approvals.pending', () => new Promise((ok) => { release = () => ok({ items: [approval(A1, S1)], nextCursor: null }); }));
    await renderShellApp('vi', { engine });
    const user = userEvent.setup();
    await user.keyboard(KEYS);
    await user.keyboard('{Control>}5{/Control}');
    await act(async () => release());
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(activeIcon()).toBe('audit');
    expect(shell.state.locations.sessions ?? null).toBeNull();
  });
});

describe('T-16-22: đích tạm useScreenTarget', () => {
  const setup = async () => {
    await renderShellApp('vi');
    return userEvent.setup();
  };

  it('thẻ gắn muộn (dữ liệu về sau) vẫn nhận đích', async () => {
    late = true;
    const user = await setup();
    act(() => shell.navigate('sessions', S1, { kind: 'approval', id: A1 }));
    expect(ran).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'load' }));
    expect(ran.mock.calls).toEqual([[A1]]);
    expect(focused()).toBe(A1);
  });

  it.each(['navigate', 'back', 'forward'] as const)('đích chưa đọc bị xoá khi %s', async (how) => {
    late = true;
    const user = await setup();
    act(() => shell.navigate('sessions', S2));
    act(() => shell.navigate('sessions', S1));
    if (how === 'forward') act(() => shell.back());
    act(() => shell.navigate('sessions', undefined, { kind: 'approval', id: A1 }));
    act(() => (how === 'navigate' ? shell.navigate('sessions', S2) : shell[how]()));
    await user.click(screen.getByRole('button', { name: 'load' }));
    expect(ran).not.toHaveBeenCalled();
  });

  it('khác loại, khác id hoặc ở màn khác → không chạy', async () => {
    await setup();
    act(() => shell.navigate('sessions', S1, { kind: 'provider', id: A1 }));
    act(() => shell.navigate('sessions', S1, { kind: 'approval', id: id(99) }));
    expect(ran).not.toHaveBeenCalled();
    // Màn Cần bạn đã mở (giữ sống, đang ẩn) có cùng thẻ: chỉ thẻ ở màn đích chạy.
    act(() => shell.navigate('needsYou'));
    act(() => shell.navigate('sessions', S1, { kind: 'approval', id: A1 }));
    expect(ran.mock.calls).toEqual([[A1]]);
    expect(document.activeElement?.closest('[data-screen]')?.getAttribute('data-screen')).toBe('sessions');
  });
});

describe('F16 R12: Ctrl+Shift+N ở cửa sổ phụ', () => {
  const renderWindow = async (items: ApprovalSummary[]) => {
    const focusMain = vi.fn();
    (globalThis as { aidev?: unknown }).aidev = { window: { focusMain, onNavigate: () => () => {} } };
    render(<App engine={engineWith(items).engine} i18n={createI18n('vi')} queryClient={createQueryClient()} windowMode={{ kind: 'session', sessionId: S1 }} />);
    await screen.findByRole('status', { name: 'open' });
    await userEvent.setup().keyboard(KEYS);
    return focusMain;
  };

  it('việc của session khác → mở ở cửa sổ chính kèm thẻ và project (T-16-33), cửa sổ phụ giữ session của mình', async () => {
    const focusMain = await renderWindow([approval(A2, S2)]);
    await waitFor(() => expect(focusMain).toHaveBeenCalledWith({ screen: 'sessions', location: S2, target: { kind: 'approval', id: A2 }, projectId: P1 }));
    expect(open()).toBe(S1);
  });

  it('việc không gắn project → không gửi projectId', async () => {
    const focusMain = await renderWindow([approval(A2, S2, null)]);
    await waitFor(() => expect(focusMain).toHaveBeenCalledWith({ screen: 'sessions', location: S2, target: { kind: 'approval', id: A2 } }));
  });

  it('việc của chính session này → thẻ nhận focus tại chỗ', async () => {
    const focusMain = await renderWindow([approval(A1, S1)]);
    await waitFor(() => expect(focused()).toBe(A1));
    expect(focusMain).not.toHaveBeenCalled();
  });

  it('không có việc chờ → màn Cần bạn ở cửa sổ chính', async () => {
    const focusMain = await renderWindow([]);
    await waitFor(() => expect(focusMain).toHaveBeenCalledWith({ screen: 'needsYou' }));
  });
});

describe('F16 R11 (T-16-33): cửa sổ chính nhận đích thẻ qua onNavigate (thông báo OS, cửa sổ phụ)', () => {
  type Nav = { screen: string; location?: string; target?: { kind: string; id: string }; projectId?: string };
  const listen = () => {
    const listeners = new Set<(t: Nav) => void>();
    (globalThis as { aidev?: unknown }).aidev = {
      window: { focusMain: () => {}, onNavigate: (cb: (t: Nav) => void) => (listeners.add(cb), () => listeners.delete(cb)) },
    };
    return (t: Nav) => act(() => listeners.forEach((cb) => cb(t)));
  };

  it('đích approval → như Ctrl+Shift+N: mở session, chọn project, view session, thẻ nhận focus', async () => {
    const emit = listen();
    await renderShellApp('vi', { engine: engineWith([]).engine });
    act(() => shell.setExtra({ sessions: { view: 'chats' } }));
    emit({ screen: 'sessions', location: S2, target: { kind: 'approval', id: A1 }, projectId: P1 });
    await waitFor(() => expect(focused()).toBe(A1));
    expect(activeIcon()).toBe('sessions');
    expect(open()).toBe(S2);
    expect(shell.selectedProjectId).toBe(P1);
    expect(shell.state.extras.sessions?.view).toBe('session');
    expect(ran.mock.calls).toEqual([[A1]]);
  });

  it('đích approval không kèm project → vẫn mở session và thẻ, project đang chọn giữ nguyên', async () => {
    const emit = listen();
    await renderShellApp('vi', { engine: engineWith([]).engine });
    const before = shell.selectedProjectId;
    emit({ screen: 'sessions', location: S1, target: { kind: 'approval', id: A2 } });
    await waitFor(() => expect(focused()).toBe(A2));
    expect(open()).toBe(S1);
    expect(shell.selectedProjectId).toBe(before);
  });

  it('đích approval thiếu session → chỉ mở màn, không có thẻ nào chạy', async () => {
    const emit = listen();
    await renderShellApp('vi', { engine: engineWith([]).engine });
    emit({ screen: 'sessions', target: { kind: 'approval', id: A1 } });
    await waitFor(() => expect(activeIcon()).toBe('sessions'));
    expect(open()).toBe('empty');
    expect(ran).not.toHaveBeenCalled();
  });
});
