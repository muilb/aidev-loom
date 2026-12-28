/// <reference lib="dom" />
// T-16-41 trên bản đóng gói E2E: thao tác thật trong giao diện của cửa sổ project (F16 §4.9) — mở từ menu cây, nội dung theo
// project, Settings ở cửa sổ chính, đổi ngôn ngữ ở mọi cửa sổ, nhớ vị trí riêng. Phần của main ở project-window.e2e.ts.
import path from 'node:path';
import { type ElectronApplication, type Page, expect, test } from '@playwright/test';
import { call, cleanupTmp, launch, repoWithRemote, tmp } from './packaged.ts';

test.describe.configure({ timeout: 180_000 });
test.afterAll(cleanupTmp);

async function register(win: Page, name: string): Promise<{ id: string; name: string }> {
  const { repo } = repoWithRemote(`aidev e2e ui ${name} `, { 'README.md': `# ${name}\n` });
  await call(win, 'project.register', { path: repo, name });
  const { items } = await call<{ items: { project: { id: string; path: string } }[] }>(win, 'projects.list', {});
  const p = items.map((i) => i.project).find((x) => path.resolve(x.path).toLowerCase() === path.resolve(repo).toLowerCase());
  if (!p) throw new Error('không thấy project vừa thêm');
  return { id: p.id, name };
}
const icon = (p: Page, screen: string) => p.locator(`.shell-iconbar button[data-screen="${screen}"]`);
const visible = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).map((w) => w.getTitle()).sort());
const resize = async (app: ElectronApplication, page: Page, width: number, height: number): Promise<void> =>
  (await app.browserWindow(page)).evaluate((w, size) => w.setContentSize(size.width, size.height), { width, height });
const own = (app: ElectronApplication, id: string) => app.windows().find((p) => p.url().includes(`projectId=${id}`));

test('AC-16-19, AC-16-20, AC-16-23, AC-16-25: mở từ menu cây, làm việc hai cửa sổ, mở lại đúng chỗ', async () => {
  const info = test.info();
  const home = tmp('aidev e2e cua so ui ');
  let shop: { id: string; name: string };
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
    await resize(app, second, 1000, 700);
    await expect(shell).toHaveAttribute('data-layout', 'overlay');
    await expect(tree).toHaveCount(0);
    await icon(second, 'sessions').click();
    await expect(tree).toBeVisible();
    await resize(app, second, 1280, 800);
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
    await expect.poll(() => visible(again.app), { timeout: 60_000 }).toEqual(['aidev', 'web-shop — aidev'].sort());
    const second = own(again.app, shop.id);
    if (!second) throw new Error('thiếu cửa sổ project');
    await expect(icon(second, 'workflows')).toHaveAttribute('aria-current', 'page');
    await expect(icon(again.win, 'audit')).toHaveAttribute('aria-current', 'page');
  } finally {
    await again.app.close();
  }
});
