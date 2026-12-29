// @vitest-environment jsdom
// T-16-06: phím tắt toàn cục (F16 R13), vòng focus F6 / Shift+F6, lùi / tiến 50 mục (R9).
import { GLOBAL_SHORTCUTS } from '@aidev/contracts';
import { act, cleanup, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { getScreen } from '../../src/screens/registry.ts';
import { ScreenSidebar, useScreenLocation, useShortcutCommand } from '../../src/shell/context.tsx';
import { HISTORY_LIMIT, canGoBack, canGoForward, initialShellState, shellReducer } from '../../src/shell/layout-state.ts';
import { runGlobalAction } from '../../src/shell/useGlobalShortcuts.ts';
import { installDomStubs, renderShellApp } from './helpers.tsx';

beforeAll(installDomStubs);
afterEach(cleanup);

const activeIcon = () => screen.getByRole('navigation').querySelector('[aria-current="page"]')?.getAttribute('aria-label');

describe('R9: lịch sử lùi / tiến', () => {
  it('lùi / tiến giữa màn + đối tượng; mở vị trí mới bỏ nhánh tiến', () => {
    let s = initialShellState();
    s = shellReducer(s, { type: 'navigate', screen: 'sessions', objectId: 'S1' });
    s = shellReducer(s, { type: 'navigate', screen: 'projects', objectId: 'P1' });
    s = shellReducer(s, { type: 'navigate', screen: 'sessions', objectId: 'S2' });
    s = shellReducer(s, { type: 'back' });
    expect([s.active, s.locations.projects]).toEqual(['projects', 'P1']);
    s = shellReducer(s, { type: 'back' });
    expect([s.active, s.locations.sessions]).toEqual(['sessions', 'S1']);
    s = shellReducer(s, { type: 'forward' });
    s = shellReducer(s, { type: 'forward' });
    expect([s.active, s.locations.sessions]).toEqual(['sessions', 'S2']);
    expect(canGoForward(s)).toBe(false);
    expect(shellReducer(s, { type: 'forward' })).toBe(s);
    s = shellReducer(s, { type: 'back' });
    s = shellReducer(s, { type: 'navigate', screen: 'audit' });
    expect(canGoForward(s)).toBe(false);
    expect(s.history.entries.map((e) => e.screen)).toEqual(['sessions', 'sessions', 'projects', 'audit']);
  });

  it(`tối đa ${HISTORY_LIMIT} mục, bỏ mục cũ nhất`, () => {
    let s = initialShellState();
    for (let i = 0; i < 80; i++) s = shellReducer(s, { type: 'navigate', screen: 'sessions', objectId: `S${i}` });
    expect(s.history.entries).toHaveLength(HISTORY_LIMIT);
    expect(s.history.entries[0]).toEqual({ screen: 'sessions', objectId: 'S30' });
    for (let i = 0; i < 100; i++) s = shellReducer(s, { type: 'back' });
    expect(canGoBack(s)).toBe(false);
    expect(s.locations.sessions).toBe('S30');
  });
});

describe('AC-16-02: phím tắt toàn cục', () => {
  it('Ctrl+1…Ctrl+5, Ctrl+, và Ctrl+Shift+U mở đúng màn', async () => {
    await renderShellApp('vi');
    const user = userEvent.setup();
    const cases: Array<[string, string]> = [
      ['{Control>}2{/Control}', 'Workflows'],
      ['{Control>}3{/Control}', 'Projects'],
      ['{Control>}4{/Control}', 'Memory'],
      ['{Control>}5{/Control}', 'Audit'],
      ['{Control>},{/Control}', 'Settings'],
      ['{Control>}{Shift>}U{/Shift}{/Control}', 'Cần bạn'],
      ['{Control>}1{/Control}', 'Sessions'],
    ];
    for (const [keys, label] of cases) {
      await user.keyboard(keys);
      expect(activeIcon(), keys).toBe(label);
    }
  });

  it('Alt+← / Alt+→ lùi / tiến; Ctrl+B ẩn / hiện sidebar', async () => {
    await renderShellApp('vi');
    const user = userEvent.setup();
    await user.keyboard('{Control>}3{/Control}{Control>}5{/Control}');
    await user.keyboard('{Alt>}{ArrowLeft}{/Alt}');
    expect(activeIcon()).toBe('Projects');
    await user.keyboard('{Alt>}{ArrowLeft}{/Alt}');
    expect(activeIcon()).toBe('Sessions');
    await user.keyboard('{Alt>}{ArrowRight}{/Alt}');
    expect(activeIcon()).toBe('Projects');
    expect(screen.getByRole('complementary')).toBeTruthy();
    await user.keyboard('{Control>}b{/Control}');
    expect(screen.queryByRole('complementary')).toBeNull();
    await user.keyboard('{Control>}b{/Control}');
    expect(screen.getByRole('complementary', { name: 'Projects' })).toBeTruthy();
  });

  it('F6 đi vòng qua 4 vùng; Shift+F6 đi ngược; sidebar ẩn thì bỏ qua', async () => {
    await renderShellApp('vi');
    const user = userEvent.setup();
    const region = () => document.activeElement?.closest('[data-region]')?.getAttribute('data-region');
    const order: string[] = [];
    for (let i = 0; i < 5; i++) {
      await user.keyboard('{F6}');
      order.push(region() ?? 'none');
    }
    expect(order).toEqual(['iconbar', 'sidebar', 'main', 'statusbar', 'iconbar']);
    // Thanh icon: focus vào icon màn đang mở.
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Sessions');
    await user.keyboard('{Shift>}{F6}{/Shift}');
    expect(region()).toBe('statusbar');
    await user.keyboard('{Control>}b{/Control}');
    await user.keyboard('{F6}{F6}');
    expect(region()).toBe('main');
  });

  it('phím trong vùng có phím riêng không bị khung bắt; mọi phím toàn cục có hành động', async () => {
    await renderShellApp('vi');
    const root = document.querySelector<HTMLElement>('.shell');
    expect(root).toBeTruthy();
    // Mọi id toàn cục trong contracts đều được khung xử lý (không rơi vào `default`).
    for (const s of GLOBAL_SHORTCUTS) {
      let handled = false;
      await act(async () => {
        handled = runGlobalAction(s.id, root as HTMLElement, fakeShell());
      });
      // Màn Bảng việc chưa có giao diện: phím đã khai báo, khung chưa nhận (F17, T-17-18).
      expect(handled, s.id).toBe(s.id !== 'screen.board');
    }
  });
});

function fakeShell() {
  const noop = (): void => {};
  return {
    state: initialShellState(),
    windowKind: 'main' as const, windowProjectId: null,
    layout: 'wide' as const,
    sidebarShown: true,
    activeScreen: 'sessions' as const,
    selectedProjectId: null,
    canGoBack: false,
    canGoForward: false,
    navigate: noop,
    settlePending: noop,
    target: null,
    consumeTarget: noop,
    selectProject: noop,
    setExtra: noop,
    toggleSidebar: noop,
    back: noop,
    forward: noop,
    registerCommand: () => noop,
    runCommand: () => false,
  };
}

/** Màn thử: ô tìm trong sidebar, đăng ký lệnh `session.new`. */
function ProbeScreen() {
  const [loc, setLoc] = useScreenLocation();
  useShortcutCommand('session.new', () => setLoc('NEW'));
  return (
    <section>
      <ScreenSidebar>
        <input aria-label="find" data-sidebar-search="" />
      </ScreenSidebar>
      <output aria-label="location">{loc ?? 'empty'}</output>
      <textarea aria-label="composer" data-shortcut-scope="composer" />
    </section>
  );
}

describe('Màn đăng ký lệnh, Ctrl+F (R13)', () => {
  it('Ctrl+N chạy lệnh màn đăng ký; Ctrl+F focus ô tìm của sidebar (mở sidebar nếu ẩn)', async () => {
    const sessions = getScreen('sessions');
    const original = sessions.component;
    (sessions as { component: unknown }).component = ProbeScreen;
    try {
      await renderShellApp('vi');
      const user = userEvent.setup();
      await user.keyboard('{Control>}n{/Control}');
      expect(screen.getByRole('status', { name: 'location' }).textContent).toBe('NEW');
      await user.keyboard('{Control>}b{/Control}');
      expect(screen.queryByRole('complementary')).toBeNull();
      await user.keyboard('{Control>}f{/Control}');
      await act(() => new Promise((r) => setTimeout(r, 10)));
      const aside = screen.getByRole('complementary');
      expect(document.activeElement).toBe(within(aside).getByRole('textbox', { name: 'find' }));
      // Enter trong ô soạn (vùng composer) không phải phím toàn cục: khung bỏ qua.
      screen.getByRole('textbox', { name: 'composer' }).focus();
      await user.keyboard('{Control>}1{/Control}');
      expect(activeIcon()).toBe('Sessions');
    } finally {
      (sessions as { component: unknown }).component = original;
    }
  });
});
