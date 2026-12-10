// @vitest-environment jsdom
// T-16-05: bố cục 4 vùng, thanh icon + tooltip VI/JA, sidebar kéo rộng / ẩn nhớ theo màn, nhớ vị trí từng màn.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { useState } from 'react';
import { createI18n } from '../../src/i18n/i18n.ts';
import { SCREENS, getScreen } from '../../src/screens/registry.ts';
import { ScreenSidebar, useScreenLocation, useShell } from '../../src/shell/context.tsx';
import {
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  clampSidebarWidth,
  initialShellState,
  isSidebarVisible,
  shellReducer,
  sidebarOf,
} from '../../src/shell/layout-state.ts';
import { Shell } from '../../src/shell/Shell.tsx';
import { installDomStubs, renderShellApp } from './helpers.tsx';

beforeAll(installDomStubs);
afterEach(cleanup);

describe('layout-state (F16 R3, R4, R5)', () => {
  it('R3: độ rộng sidebar kẹp trong 200–480 px, nhớ theo từng màn', () => {
    expect(clampSidebarWidth(10)).toBe(SIDEBAR_MIN_WIDTH);
    expect(clampSidebarWidth(9999)).toBe(SIDEBAR_MAX_WIDTH);
    expect(clampSidebarWidth(Number.NaN)).toBe(SIDEBAR_DEFAULT_WIDTH);
    let s = initialShellState();
    s = shellReducer(s, { type: 'setSidebarWidth', screen: 'sessions', width: 333.4 });
    s = shellReducer(s, { type: 'toggleSidebar', screen: 'projects' });
    expect(sidebarOf(s, 'sessions')).toEqual({ width: 333, hidden: false });
    expect(sidebarOf(s, 'projects')).toEqual({ width: SIDEBAR_DEFAULT_WIDTH, hidden: true });
    expect(sidebarOf(s, 'audit')).toEqual({ width: SIDEBAR_DEFAULT_WIDTH, hidden: false });
    expect(isSidebarVisible(s, 'projects')).toBe(false);
  });

  it('R2: Cần bạn không có sidebar, ẩn / hiện không áp dụng', () => {
    const s = shellReducer(initialShellState('needsYou'), { type: 'toggleSidebar' });
    expect(s).toEqual(initialShellState('needsYou'));
    expect(isSidebarVisible(s)).toBe(false);
  });

  it('R4: mở màn giữ đối tượng đang mở của màn đó; màn đã mở nằm trong visited', () => {
    let s = initialShellState();
    s = shellReducer(s, { type: 'navigate', screen: 'sessions', objectId: 'S1' });
    s = shellReducer(s, { type: 'navigate', screen: 'projects', objectId: 'P1' });
    s = shellReducer(s, { type: 'navigate', screen: 'sessions' });
    expect(s.active).toBe('sessions');
    expect(s.locations).toEqual({ sessions: 'S1', projects: 'P1' });
    expect(s.visited).toEqual(['sessions', 'projects']);
    expect(shellReducer(s, { type: 'navigate', screen: 'sessions' })).toBe(s);
  });

  it('R5: project đang chọn', () => {
    const s = shellReducer(initialShellState(), { type: 'selectProject', projectId: 'P9' });
    expect(s.selectedProjectId).toBe('P9');
  });
});

describe('AC-16-01: mở app lần đầu', () => {
  it('màn Sessions, thanh icon đủ 5 màn trên + Cần bạn + Settings, 4 vùng', async () => {
    renderShellApp('vi');
    const nav = screen.getByRole('navigation', { name: 'Điều hướng chính' });
    const buttons = within(nav).getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Sessions', 'Workflows', 'Projects', 'Memory', 'Audit', 'Cần bạn', 'Settings']);
    expect(within(nav).getByRole('button', { name: 'Sessions' }).getAttribute('aria-current')).toBe('page');
    expect(await screen.findByRole('heading', { name: 'Sessions' })).toBeTruthy();
    expect(screen.getByRole('complementary', { name: 'Sessions' })).toBeTruthy();
    expect(screen.getByRole('main')).toBeTruthy();
    expect(screen.getByRole('contentinfo', { name: 'Thanh trạng thái' })).toBeTruthy();
    expect(screen.getByRole('separator', { name: 'Kéo để đổi độ rộng sidebar' })).toBeTruthy();
  });

  for (const lng of ['vi', 'ja'] as const) {
    it(`mỗi icon có tooltip ${lng.toUpperCase()}`, async () => {
      const { i18n } = renderShellApp(lng);
      const user = userEvent.setup();
      for (const s of SCREENS) {
        const label = i18n.t(s.labelKey);
        const button = screen.getByRole('button', { name: label });
        await act(async () => {
          button.focus();
        });
        const tip = await screen.findByRole('tooltip');
        expect(tip.textContent).toBe(label);
        await user.keyboard('{Escape}');
      }
    });
  }
});

describe('Sidebar (F16 R3)', () => {
  it('kéo rộng bằng phím, nhớ độ rộng theo màn; bấm icon màn đang mở ẩn / hiện', async () => {
    renderShellApp('vi');
    const user = userEvent.setup();
    const sep = screen.getByRole('separator');
    sep.focus();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(sep.getAttribute('aria-valuenow')).toBe(String(SIDEBAR_DEFAULT_WIDTH + 32));
    await user.keyboard('{End}');
    expect(screen.getByRole('separator').getAttribute('aria-valuenow')).toBe(String(SIDEBAR_MAX_WIDTH));

    await user.click(screen.getByRole('button', { name: 'Projects' }));
    expect(screen.getByRole('separator').getAttribute('aria-valuenow')).toBe(String(SIDEBAR_DEFAULT_WIDTH));
    // ẩn sidebar Projects
    const projects = screen.getByRole('button', { name: 'Projects' });
    expect(projects.getAttribute('aria-expanded')).toBe('true');
    await user.click(projects);
    expect(projects.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.queryByRole('separator')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Sessions' }));
    expect(screen.getByRole('complementary', { name: 'Sessions' })).toBeTruthy();
    expect(screen.getByRole('separator').getAttribute('aria-valuenow')).toBe(String(SIDEBAR_MAX_WIDTH));
    await user.click(screen.getByRole('button', { name: 'Projects' }));
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('kéo chuột đổi độ rộng, kẹp 200–480', () => {
    renderShellApp('vi');
    const sep = screen.getByRole('separator');
    fireEvent.pointerDown(sep, { button: 0, clientX: 300, pointerId: 1 });
    fireEvent.pointerMove(sep, { clientX: 350, pointerId: 1 });
    expect(sep.getAttribute('aria-valuenow')).toBe(String(SIDEBAR_DEFAULT_WIDTH + 50));
    fireEvent.pointerMove(sep, { clientX: -500, pointerId: 1 });
    expect(sep.getAttribute('aria-valuenow')).toBe(String(SIDEBAR_MIN_WIDTH));
    fireEvent.pointerUp(sep, { pointerId: 1 });
    fireEvent.pointerMove(sep, { clientX: 900, pointerId: 1 });
    expect(sep.getAttribute('aria-valuenow')).toBe(String(SIDEBAR_MIN_WIDTH));
  });

  it('Cần bạn ẩn sidebar (R2)', async () => {
    renderShellApp('vi');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Cần bạn' }));
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(screen.getByRole('button', { name: 'Cần bạn' }).getAttribute('aria-expanded')).toBeNull();
  });
});

/** Màn thử: sidebar + ô nhập (state cục bộ) + đối tượng đang mở. */
function ProbeScreen() {
  const [loc, setLoc] = useScreenLocation();
  const [draft, setDraft] = useState('');
  const shell = useShell();
  return (
    <section>
      <ScreenSidebar>
        <button type="button" onClick={() => setLoc('S42')}>
          open-S42
        </button>
      </ScreenSidebar>
      <output aria-label="location">{loc ?? 'empty'}</output>
      <output aria-label="project">{shell.selectedProjectId ?? 'none'}</output>
      <input aria-label="draft" value={draft} onChange={(e) => setDraft(e.target.value)} />
      <button type="button" onClick={() => shell.selectProject('P1')}>
        select-P1
      </button>
    </section>
  );
}

describe('Gắn màn vào khung (F16 R4, R5)', () => {
  it('ScreenSidebar vào vùng sidebar; chuyển màn rồi quay lại còn nguyên vị trí và state cục bộ', async () => {
    const i18n = createI18n('vi');
    const sessions = getScreen('sessions');
    const original = sessions.component;
    // Thay component màn Sessions bằng màn thử trong phạm vi test này.
    (sessions as { component: unknown }).component = ProbeScreen;
    try {
      render(
        <I18nextProvider i18n={i18n}>
          <Shell />
        </I18nextProvider>,
      );
      const user = userEvent.setup();
      const aside = screen.getByRole('complementary', { name: 'Sessions' });
      await user.click(within(aside).getByRole('button', { name: 'open-S42' }));
      expect(screen.getByRole('status', { name: 'location' }).textContent).toBe('S42');
      await user.type(screen.getByRole('textbox', { name: 'draft' }), 'chưa gửi');
      await user.click(screen.getByRole('button', { name: 'select-P1' }));

      await user.click(screen.getByRole('button', { name: 'Projects' }));
      expect(screen.queryByRole('textbox', { name: 'draft' })).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Sessions' }));
      expect(screen.getByRole('status', { name: 'location' }).textContent).toBe('S42');
      expect((screen.getByRole('textbox', { name: 'draft' }) as HTMLInputElement).value).toBe('chưa gửi');
      expect(screen.getByRole('status', { name: 'project' }).textContent).toBe('P1');
    } finally {
      (sessions as { component: unknown }).component = original;
    }
  });
});
