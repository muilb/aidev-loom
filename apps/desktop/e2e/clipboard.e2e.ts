/// <reference lib="dom" />
// T-16-43 trên bản đóng gói E2E: nút Sao chép dùng `navigator.clipboard.writeText`, nên trang của app phải ghi được
// clipboard của máy ở cửa sổ chính và cửa sổ project; đọc clipboard và quyền khác vẫn bị từ chối (01 §6.4).
// Nút thật được bấm ở E2E của từng màn (T-03-23, T-01-15).
import { type ElectronApplication, type Page, expect, test } from '@playwright/test';
import { call, cleanupTmp, launch, repoWithRemote, tmp } from './packaged.ts';

type W = { aidev: { window: { openProject(id: string): void } } };

test.describe.configure({ timeout: 180_000 });
test.afterAll(cleanupTmp);

/** Kết quả của một lời gọi clipboard trong trang: 'ok' hoặc thông báo lỗi của Chromium. */
const write = (p: Page, text: string) =>
  p.evaluate((t) => navigator.clipboard.writeText(t).then(() => 'ok', (e: Error) => `${e.name}: ${e.message}`), text);
const read = (p: Page) => p.evaluate(() => navigator.clipboard.readText().then(() => 'ok', (e: Error) => `${e.name}: ${e.message}`));
const clipboardText = (app: ElectronApplication) => app.evaluate(({ clipboard }) => clipboard.readText());

/** Clipboard chỉ dùng được ở cửa sổ đang có focus: đưa cửa sổ của trang lên trước rồi chờ trang nhận focus. */
async function focus(app: ElectronApplication, p: Page): Promise<void> {
  const w = await app.browserWindow(p);
  await expect
    .poll(async () => {
      await w.evaluate((b) => b.focus());
      await p.bringToFront();
      return p.evaluate(() => document.hasFocus());
    })
    .toBe(true);
}

async function canCopyOnly(app: ElectronApplication, p: Page, text: string): Promise<void> {
  await focus(app, p);
  await app.evaluate(({ clipboard }) => clipboard.clear());
  expect(await write(p, text)).toBe('ok');
  // T-16-77: trên Windows, lần đọc đầu có lúc chưa ra chữ Unicode và Electron trả bản ANSI hỏng dấu. Đọc lại tới khi đúng từng ký tự.
  await expect.poll(() => clipboardText(app)).toBe(text);
  // Chiều ngược lại: trang không đọc được clipboard, dù chính nó vừa ghi.
  expect(await read(p)).toMatch(/^NotAllowedError: .*permission denied/i);
}

test('T-16-43: cửa sổ chính và cửa sổ project sao chép được; không đọc được clipboard, không có quyền khác', async () => {
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev e2e sao chep ') });
  try {
    await canCopyOnly(app, win, 'aidev/e2e/nhánh-chính');
    // Vị trí: 1 = PERMISSION_DENIED.
    expect(await win.evaluate(() => new Promise((r) => navigator.geolocation.getCurrentPosition(() => r('ok'), (e) => r(e.code))))).toBe(1);

    const { repo } = repoWithRemote('aidev e2e sao chep repo ', { 'README.md': '# sao chep\n' });
    const { project } = await call<{ project: { id: string } }>(win, 'project.register', { path: repo });
    const [second] = await Promise.all([
      app.waitForEvent('window'),
      win.evaluate((id) => (window as unknown as W).aidev.window.openProject(id), project.id),
    ]);
    await second.waitForLoadState();
    expect(second.url()).toContain(`window=project&projectId=${project.id}`);
    await canCopyOnly(app, second, 'aidev/e2e/cửa-sổ-project');
  } finally {
    await app.close();
  }
});
