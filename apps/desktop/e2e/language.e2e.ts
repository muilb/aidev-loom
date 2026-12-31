/// <reference lib="dom" />
// T-05-64 trên bản đóng gói E2E: lúc mở chỉ nạp chữ của một ngôn ngữ; đổi trong Settings thì nạp ngôn ngữ kia; lần mở sau đúng
// tiếng ngay từ khung chờ. Cửa sổ project đổi theo: project-window-ui.e2e.ts.
import { type Page, expect, test } from '@playwright/test';
import { call, cleanupTmp, launch, tmp } from './packaged.ts';

test.describe.configure({ timeout: 120_000 });
test.afterAll(cleanupTmp);

/** Tải lại trang, trả mọi dòng chữ và ngôn ngữ đã hiện từ khung chờ tới khi có khung app. */
async function reopen(win: Page): Promise<{ texts: string[]; langs: string[] }> {
  await win.reload();
  await expect(win.locator('.shell-iconbar')).toBeVisible();
  return win.evaluate(() => (globalThis as unknown as { __seen: { texts: string[]; langs: string[] } }).__seen);
}

test('AC-12-09, F12 R13: chỉ nạp ngôn ngữ đang dùng, khung chờ đúng tiếng, đổi trong Settings có hiệu lực ngay', async () => {
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev e2e ngon ngu ') });
  /** Ngôn ngữ của các tệp chữ mà trang đã xin, từ lần xoá gần nhất. */
  const asked: string[] = [];
  win.on('request', (r) => asked.push(...(/aidev-strings-(\w+)-/.exec(r.url())?.slice(1) ?? [])));
  try {
    await win.context().addInitScript(() => {
      const seen = { texts: [] as string[], langs: [] as string[] };
      (globalThis as unknown as { __seen: typeof seen }).__seen = seen;
      new MutationObserver(() => {
        const text = document.getElementById('root')?.textContent ?? '';
        if (text === '') return;
        if (seen.texts.at(-1) !== text) seen.texts.push(text);
        if (seen.langs.at(-1) !== document.documentElement.lang) seen.langs.push(document.documentElement.lang);
      }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
    });
    await call(win, 'settings.update', { general: { language: 'vi' } });
    await expect(win.locator('html')).toHaveAttribute('lang', 'vi');
    asked.length = 0;
    expect((await reopen(win)).langs).toEqual(['vi']);
    expect(asked).toEqual(['vi']);

    await win.locator('.shell-iconbar button[data-screen="settings"]').click();
    await win.getByRole('radio', { name: '日本語' }).click();
    await expect(win.getByRole('radiogroup', { name: '表示言語' })).toBeVisible();
    await expect(win.locator('html')).toHaveAttribute('lang', 'ja');
    expect(asked).toEqual(['vi', 'ja']);

    asked.length = 0;
    const ja = await reopen(win);
    expect(ja.langs).toEqual(['ja']);
    expect(ja.texts[0]).toBe('aidev を起動しています…');
    expect(asked).toEqual(['ja']);
    // Không lúc nào hiện khoá chuỗi thay cho chữ.
    expect(ja.texts.filter((t) => /\b(?:common|f\d\d):|\b(?:boot|screen|status)\.\w/.test(t))).toEqual([]);
  } finally {
    await app.close();
  }
});

test('F12 R13: tệp chữ của ngôn ngữ đã nhớ không đọc được → app vẫn mở bằng ngôn ngữ còn lại', async () => {
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev e2e chu hong ') });
  try {
    await call(win, 'settings.update', { general: { language: 'vi' } });
    await expect(win.locator('html')).toHaveAttribute('lang', 'vi');
    let refused = 0;
    await win.route(/aidev-strings-ja-/, (r) => (refused++, r.abort()));
    // Lệnh chặn chỉ có tác dụng với tệp của trang được nạp sau đó.
    await win.reload();
    await expect(win.locator('.shell-iconbar')).toBeVisible();
    // Lựa chọn 日本語 không nạp được: màn và ô chọn ở lại tiếng Việt.
    await win.locator('.shell-iconbar button[data-screen="settings"]').click();
    await win.getByRole('radio', { name: '日本語' }).click();
    // Lúc tệp còn đang nạp thì ô chọn cũng là tiếng Việt: chờ tệp bị từ chối rồi mới xem.
    await expect.poll(() => refused).toBe(1);
    expect((await call<{ general: { language: string } }>(win, 'settings.get', {})).general.language).toBe('vi');
    await expect(win.getByRole('radio', { name: 'Tiếng Việt' })).toBeChecked();
    await expect(win.locator('html')).toHaveAttribute('lang', 'vi');
    await win.evaluate(() => localStorage.setItem('aidev.language', 'ja'));
    await win.reload();
    await expect(win.locator('.shell-iconbar')).toBeVisible();
    await expect(win.locator('html')).toHaveAttribute('lang', 'vi');
    expect(refused).toBe(2);
  } finally {
    await app.close();
  }
});
