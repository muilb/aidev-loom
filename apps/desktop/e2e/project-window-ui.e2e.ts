/// <reference lib="dom" />
// T-16-41 trên bản đóng gói E2E: thao tác thật trong giao diện của cửa sổ project (F16 §4.9) — mở từ menu cây, nội dung theo
// project, Settings ở cửa sổ chính, đổi ngôn ngữ ở mọi cửa sổ, nhớ vị trí riêng. Phần của main ở project-window.e2e.ts.
import { expect, test } from '@playwright/test';
import { call, cleanupTmp, launch, setWindowSize, tmp } from './packaged.ts';
import { MAIN, type Registered, close, icon, openProject, projectPage, register, shown } from './project-window.ts';

test.describe.configure({ timeout: 180_000 });
test.afterAll(cleanupTmp);


test('AC-16-19, AC-16-20, AC-16-23, AC-16-25: mở từ menu cây, làm việc hai cửa sổ, mở lại đúng chỗ', async () => {
  const info = test.info();
  const home = tmp('aidev e2e cua so ui ');
  let shop: Registered;
  const { app, win } = await launch({ AIDEV_HOME: home });
  try {
    shop = await register(win, 'web-shop');
    await register(win, 'api-server');
    await call(win, 'settings.update', { general: { language: 'vi' } });
    await win.reload();
    const folder = win.getByRole('treeitem', { name: /web-shop/ });
    await folder.click({ button: 'right' });
    await win.screenshot({ path: info.outputPath('menu.png') });
    const [second] = await Promise.all([app.waitForEvent('window'), win.getByRole('menuitem', { name: 'Mở project trong cửa sổ mới' }).click()]);

    // Cỡ lúc mở theo màn hình của máy (runner CI ~1 008 px) nên đặt cỡ rõ ràng. Hẹp (R15): cây ẩn, bấm icon màn là hiện.
    const shell = second.locator('.shell');
    const tree = second.getByRole('treeitem', { name: /web-shop/ });
    await setWindowSize(app, second, 1000, 700);
    await expect(shell).toHaveAttribute('data-layout', 'overlay');
    await expect(tree).toHaveCount(0);
    await icon(second, 'sessions').click();
    await expect(tree).toBeVisible();
    await setWindowSize(app, second, 1280, 800);
    await expect(shell).toHaveAttribute('data-layout', 'wide');

    // Chỉ project của cửa sổ, không có dòng thêm project; màn Workflows và Memory không có ô đổi project.
    await expect(tree).toBeVisible();
    await expect(second.getByRole('treeitem', { name: /api-server|Thêm project/ })).toHaveCount(0);
    await expect(win.getByRole('treeitem', { name: /api-server/ })).toBeVisible();
    await second.screenshot({ path: info.outputPath('project.png') });
    for (const screen of ['workflows', 'memory']) {
      await icon(second, screen).click();
      await expect(icon(second, screen)).toHaveAttribute('aria-current', 'page');
      await expect(second.locator('.screen-project')).toHaveCount(0);
    }

    // Session mới: đúng project, không đổi được.
    await second.keyboard.press('Control+n');
    const project = second.getByRole('dialog').getByRole('combobox', { name: 'Project' });
    await expect(project).toHaveValue(shop.id);
    await expect(project).toBeDisabled();
    await second.screenshot({ path: info.outputPath('session-moi.png') });
    await second.keyboard.press('Escape');

    // Settings mở ở cửa sổ chính; đổi ngôn ngữ ở đó thì cửa sổ project đổi theo.
    await icon(second, 'settings').click();
    await expect(icon(win, 'settings')).toHaveAttribute('aria-current', 'page');
    await expect(icon(second, 'memory')).toHaveAttribute('aria-current', 'page');
    await call(win, 'settings.update', { general: { language: 'ja' } });
    await expect(second.getByRole('button', { name: 'メインウィンドウ' })).toBeVisible({ timeout: 1_000 });
    await call(second, 'settings.update', { general: { language: 'vi' } });

    // Hai cửa sổ ở hai màn khác nhau, đợi lưu rồi thoát.
    await icon(second, 'workflows').click();
    await icon(win, 'audit').click();
    await expect.poll(async () => (await call<{ ui: { lastScreen: string; projectWindows?: Record<string, { lastScreen?: string }> } }>(win, 'settings.get', {})).ui).toMatchObject({
      lastScreen: 'audit',
      projectWindows: { [shop.id]: { open: true, lastScreen: 'workflows' } },
    });
  } finally {
    await app.close();
  }

  const again = await launch({ AIDEV_HOME: home });
  try {
    await expect.poll(() => shown(again.app), { timeout: 60_000 }).toEqual([MAIN, shop.title].sort());
    const second = projectPage(again.app, shop.id);
    if (!second) throw new Error('thiếu cửa sổ project');
    await expect(icon(second, 'workflows')).toHaveAttribute('aria-current', 'page');
    await expect(icon(again.win, 'audit')).toHaveAttribute('aria-current', 'page');
  } finally {
    await again.app.close();
  }
});

test('F12 R25 (T-16-48): đóng cửa sổ project còn bản nháp → hỏi; đang ẩn thì giữ; gỡ ở cửa sổ chính → báo bản nháp của cửa sổ kia', async () => {
  type G = { __aidevE2E: { simulateSlots(running: number, queued: number): number; slotsPushes(): number; trayVisible(): boolean }; __boxes?: string[] };
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev e2e nhap cua so ') });
  const answer = (r: number) =>
    app.evaluate(({ dialog }, response) => {
      const g = globalThis as unknown as G;
      dialog.showMessageBox = (async (...args: unknown[]) => {
        (g.__boxes ??= []).push((args.at(-1) as { title: string }).title);
        return { response, checkboxChecked: false };
      }) as typeof dialog.showMessageBox;
    }, r);
  const boxes = () => app.evaluate(() => (globalThis as unknown as G).__boxes ?? []);
  try {
    const shop = await register(win, 'web-shop');
    await call(win, 'settings.update', { general: { language: 'vi' } });
    await win.reload();
    await win.getByRole('treeitem', { name: /web-shop/ }).click({ button: 'right' });
    const [second] = await Promise.all([app.waitForEvent('window'), win.getByRole('menuitem', { name: 'Mở project trong cửa sổ mới' }).click()]);
    await setWindowSize(app, second, 1280, 800);
    await icon(second, 'projects').click();
    const name = second.getByLabel('Tên hiển thị');
    await name.fill('web-shop 2');
    await call(second, 'ping', {});

    // Ở lại: cửa sổ và nội dung đang sửa còn nguyên.
    await answer(1);
    await close(app, shop.title);
    await expect.poll(boxes).toEqual(['Đóng cửa sổ']);
    expect(await shown(app)).toEqual([MAIN, shop.title].sort());
    await expect(name).toHaveValue('web-shop 2');

    // Hộp gỡ ở cửa sổ chính biết bản nháp của cửa sổ kia.
    await icon(win, 'projects').click();
    await win.locator('.pj-item-main', { hasText: 'web-shop' }).click();
    const warning = win.getByText('Cửa sổ riêng của project này còn thay đổi chưa lưu.');
    await win.getByRole('button', { name: 'Gỡ khỏi app' }).click();
    await expect(warning).toBeVisible();
    await win.screenshot({ path: test.info().outputPath('go-project.png') });
    await win.getByRole('group', { name: 'Gỡ khỏi app' }).getByRole('button', { name: 'Huỷ' }).click();

    // Còn session chạy nên cả hai cửa sổ xuống khay; cửa sổ chính lên lại thì cửa sổ project vẫn ẩn, không bị đóng, không hỏi.
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as G).__aidevE2E.slotsPushes())).toBeGreaterThan(0);
    await app.evaluate(() => (globalThis as unknown as G).__aidevE2E.simulateSlots(1, 0));
    await close(app, MAIN);
    await close(app, shop.title);
    await expect.poll(() => shown(app)).toEqual([]);
    await second.evaluate(() => (window as unknown as { aidev: { window: { focusMain(): void } } }).aidev.window.focusMain());
    await expect.poll(() => shown(app)).toEqual([MAIN]);
    expect(projectPage(app, shop.id)).toBe(second);
    await openProject(win, shop.id);
    await expect.poll(() => shown(app)).toEqual([MAIN, shop.title].sort());
    await expect(name).toHaveValue('web-shop 2');
    expect(await boxes()).toHaveLength(1);

    // Bỏ thay đổi: cửa sổ đóng hẳn, hộp gỡ không còn báo.
    await answer(0);
    await close(app, shop.title);
    await expect.poll(() => projectPage(app, shop.id)).toBeUndefined();
    expect(await shown(app)).toEqual([MAIN]);
    await win.getByRole('button', { name: 'Gỡ khỏi app' }).click();
    await expect(win.getByRole('group', { name: 'Gỡ khỏi app' })).toBeVisible();
    await call(win, 'ping', {});
    await expect(warning).toHaveCount(0);
  } finally {
    await app.evaluate(() => (globalThis as unknown as G).__aidevE2E.simulateSlots(0, 0)).catch(() => undefined);
    await answer(0).catch(() => undefined);
    await app.close();
  }
});
