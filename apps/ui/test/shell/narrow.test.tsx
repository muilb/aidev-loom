// @vitest-environment jsdom
// T-16-08: cửa sổ hẹp (F16 R15, AC-16-09).
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../src/dev/fake-engine.ts';
import { createFakeProjects } from '../../src/screens/projects/fake.ts';
import { COMPACT_BELOW_PX, MIN_WINDOW, OVERLAY_BELOW_PX, layoutFor } from '../../src/shell/layout-mode.ts';
import { installDomStubs, renderShellApp, setWindowWidth } from './helpers.tsx';

beforeAll(installDomStubs);
beforeEach(() => setWindowWidth(1280, false));
afterEach(cleanup);

const shellEl = () => document.querySelector<HTMLElement>('.shell');
const bar = () => within(screen.getByRole('contentinfo'));

describe('layoutFor (F16 R15)', () => {
  it('ngưỡng 1 100 px và 800 px; tối thiểu 720 × 480', () => {
    expect(layoutFor(1280)).toBe('wide');
    expect(layoutFor(OVERLAY_BELOW_PX)).toBe('wide');
    expect(layoutFor(OVERLAY_BELOW_PX - 1)).toBe('overlay');
    expect(layoutFor(1000)).toBe('overlay');
    expect(layoutFor(COMPACT_BELOW_PX)).toBe('overlay');
    expect(layoutFor(760)).toBe('compact');
    expect(MIN_WINDOW).toEqual({ width: 720, height: 480 });
  });
});

describe('AC-16-09: cửa sổ hẹp', () => {
  it('1 000 px → sidebar là lớp phủ: đóng mặc định, mở bằng Ctrl+B / icon, Esc và bấm khung chính đóng', async () => {
    setWindowWidth(1000, false);
    await renderShellApp('vi');
    const user = userEvent.setup();
    expect(shellEl()?.dataset.layout).toBe('overlay');
    expect(screen.queryByRole('complementary')).toBeNull();
    // Không có tay kéo khi là lớp phủ.
    await user.keyboard('{Control>}b{/Control}');
    expect(screen.getByRole('complementary', { name: 'Sessions' })).toBeTruthy();
    expect(screen.queryByRole('separator')).toBeNull();
    await user.keyboard('{Control>}b{/Control}');
    expect(screen.queryByRole('complementary')).toBeNull();

    // Icon màn khác mở luôn lớp phủ của màn đó.
    await user.click(screen.getByRole('button', { name: 'Projects' }));
    expect(screen.getByRole('complementary', { name: 'Projects' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Projects' }).getAttribute('aria-expanded')).toBe('true');
    // Esc trong sidebar đóng, focus về icon.
    screen.getByRole('complementary').focus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Projects');
    // Bấm icon màn đang mở → mở lại; bấm vào khung chính → đóng.
    await user.click(screen.getByRole('button', { name: 'Projects' }));
    expect(screen.getByRole('complementary')).toBeTruthy();
    fireEvent.pointerDown(screen.getByRole('main'));
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('T-16-51: bấm trong nội dung sidebar (portal) không đóng lớp phủ; Esc ở đó đóng, focus về icon; bấm khung chính vẫn đóng', async () => {
    setWindowWidth(1000, false);
    await renderShellApp('vi', { engine: createFakeEngine({ handlers: createFakeProjects().handlers }) });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Memory' }));
    const aside = () => screen.getByRole('complementary', { name: 'Memory' });
    const project = await within(aside()).findByRole('combobox', { name: 'Project của màn này' });
    await user.click(project);
    expect(document.activeElement).toBe(project);
    expect(aside().contains(project)).toBe(true);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('complementary')).toBeNull();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Memory');
    // Esc khi focus ở khung chính không đụng tới sidebar; bấm một phần tử bên trong khung chính thì đóng.
    await user.click(screen.getByRole('button', { name: 'Memory' }));
    fireEvent.keyDown(screen.getByRole('main'), { key: 'Escape' });
    expect(aside()).toBeTruthy();
    fireEvent.pointerDown(within(screen.getByRole('main')).getByRole('heading', { name: 'Memory' }));
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('nới rộng lại ≥ 1 100 px → sidebar về cạnh khung chính theo trạng thái đã nhớ của màn', async () => {
    setWindowWidth(1000, false);
    await renderShellApp('vi');
    expect(screen.queryByRole('complementary')).toBeNull();
    act(() => setWindowWidth(1280));
    expect(shellEl()?.dataset.layout).toBe('wide');
    expect(screen.getByRole('complementary', { name: 'Sessions' })).toBeTruthy();
    expect(screen.getByRole('separator')).toBeTruthy();
  });

  it('760 px → thanh trạng thái chỉ còn Slot, Cần bạn, ⚠', async () => {
    const engine = createFakeEngine();
    engine.handle('isolation.status', () => ({ level: 'A', supported: ['A'], sensitive: [], protectedPaths: [] }));
    await renderShellApp('vi', { engine });
    expect(await bar().findByText('Mức A')).toBeTruthy();
    expect(bar().getByText('Jev tắt')).toBeTruthy();

    act(() => setWindowWidth(760));
    expect(shellEl()?.dataset.layout).toBe('compact');
    const items = bar().getAllByRole('button').map((b) => b.textContent);
    expect(items).toEqual(['▶ —', 'Cần bạn 0']);
    await act(async () => engine.emit('approvals', [{ type: 'approvals', pending: 3 }]));
    expect(await bar().findByText('Cần bạn 3')).toBeTruthy();
    await userEvent.setup().click(bar().getByText('Cần bạn 3'));
    expect(screen.getByRole('button', { name: 'Cần bạn, 3 việc đang chờ' }).getAttribute('aria-current')).toBe('page');
  });

  it('T-08-21, F16 R7: engine dừng tiến trình bằng cách dự phòng → 760 px vẫn còn ⚠, bấm mở Settings', async () => {
    setWindowWidth(760, false);
    const engine = createFakeEngine();
    engine.handle('isolation.status', () => ({ level: 'A', supported: ['A'], sensitive: [], protectedPaths: [], treeKill: 'taskkill' }));
    await renderShellApp('vi', { engine });
    const mark = await bar().findByRole('img', { name: 'Dừng tiến trình bằng cách dự phòng' });
    expect(bar().queryByText('Mức A')).toBeNull();
    await userEvent.setup().click(mark);
    expect(screen.getByRole('button', { name: 'Settings' }).getAttribute('aria-current')).toBe('page');
  });
});
