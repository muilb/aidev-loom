/// <reference lib="dom" />
// F16 R30 (T-16-46) trên bản đóng gói E2E: cửa sổ chính và cửa sổ project mở phóng to ngay từ lúc hiện, bỏ phóng to về cỡ
// thường, ẩn / thu nhỏ rồi hiện lại vẫn phóng to; cửa sổ phụ của session giữ cỡ riêng.
import { type ElectronApplication, type Page, expect, test } from '@playwright/test';
import { call, cleanupTmp, open, repoWithRemote, tmp } from './packaged.ts';

type W = { aidev: { window: { openProject(id: string): void; openSession(id: string): void; focusMain(): void } } };
/** Trạng thái phóng to đúng lúc mỗi cửa sổ mới hiện lần đầu, theo URL. */
type Shown = { __shown?: { url: string; maximized: boolean }[] };

const SESSION_ID = '01J8Z3K4N5P6Q7R8S9T0V1W2X3';

test.describe.configure({ timeout: 180_000 });
test.afterAll(cleanupTmp);

/** Ghi lại lúc cửa sổ tạo từ đây trở đi hiện lần đầu. */
const watchShown = (app: ElectronApplication) =>
  app.evaluate(({ app: a }) => {
    const shown: Shown['__shown'] = ((globalThis as Shown).__shown = []);
    a.on('browser-window-created', (_e, w) => w.once('show', () => shown.push({ url: w.webContents.getURL(), maximized: w.isMaximized() })));
  });
const shownAs = (app: ElectronApplication, urlPart: string) =>
  app.evaluate((_e, part) => (globalThis as Shown).__shown?.find((s) => s.url.includes(part))?.maximized, urlPart);
const state = async (app: ElectronApplication, page: Page) =>
  (await app.browserWindow(page)).evaluate((w) => ({ visible: w.isVisible(), maximized: w.isMaximized() }));
const OPEN = { visible: true, maximized: true };

test('AC-16-27: cửa sổ chính và cửa sổ project mở phóng to, bỏ phóng to về cỡ thường, hiện lại vẫn phóng to; cửa sổ phụ thì không', async () => {
  const { app, win } = await open({ AIDEV_HOME: tmp('aidev e2e phong to ') });
  try {
    await expect.poll(() => state(app, win), { timeout: 60_000 }).toEqual(OPEN);
    await watchShown(app);
    const { repo } = repoWithRemote('aidev e2e phong to ', { 'README.md': '# a\n' });
    const { project } = await call<{ project: { id: string } }>(win, 'project.register', { path: repo });
    const [second] = await Promise.all([
      app.waitForEvent('window'),
      win.evaluate((id) => (window as unknown as W).aidev.window.openProject(id), project.id),
    ]);
    await expect.poll(() => state(app, second)).toEqual(OPEN);
    // Phóng to sẵn ngay lần hiện đầu, không hiện ở cỡ nhỏ trước.
    expect(await shownAs(app, 'window=project')).toBe(true);

    // Thu nhỏ, hoặc đóng (cửa sổ chính chỉ ẩn khi còn cửa sổ project) rồi đưa lên lại: vẫn phóng to.
    const main = await app.browserWindow(win);
    for (const put of ['minimize', 'close'] as const) {
      await main.evaluate((w, how) => w[how](), put);
      await expect.poll(() => main.evaluate((w) => w.isVisible() && !w.isMinimized())).toBe(false);
      await second.evaluate(() => (window as unknown as W).aidev.window.focusMain());
      await expect.poll(() => state(app, win)).toEqual(OPEN);
    }

    // Bỏ phóng to: cỡ thường 1 280 × 800, màn hình nhỏ hơn thì vừa vùng làm việc.
    for (const page of [win, second]) {
      const size = await (await app.browserWindow(page)).evaluate((w) => {
        w.unmaximize();
        const { width, height } = w.getBounds();
        return { maximized: w.isMaximized(), width, height };
      });
      const area = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().workAreaSize);
      expect(size.maximized).toBe(false);
      // Máy để mức phóng 125 % / 150 % làm tròn lệch 1–2 px.
      expect(Math.abs(size.width - Math.min(1280, area.width))).toBeLessThanOrEqual(2);
      expect(Math.abs(size.height - Math.min(800, area.height))).toBeLessThanOrEqual(2);
    }

    const [session] = await Promise.all([
      app.waitForEvent('window'),
      win.evaluate((id) => (window as unknown as W).aidev.window.openSession(id), SESSION_ID),
    ]);
    await expect.poll(() => state(app, session)).toEqual({ visible: true, maximized: false });
    expect(await shownAs(app, 'window=session')).toBe(false);
  } finally {
    await app.close();
  }
});
