/// <reference lib="dom" />
// T-12-73, F04 R4: gợi ý file `@` trên bản đóng gói, engine thật + git thật. Chromium thật trả Promise từ `scrollIntoView`, jsdom thì không có
// hàm này, nên chỉ E2E thấy được lỗi làm trắng cả cửa sổ khi danh sách đổi dòng hay đóng.
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { cleanupTmp, launch, prepare, repoWithRemote, tmp } from './packaged.ts';

test.describe.configure({ timeout: 180_000 });
test.afterAll(cleanupTmp);

/** Đổi dòng bằng phím, đóng bằng Esc, xoá `@`, rồi chọn file: mỗi bước ô nhập vẫn còn đó. */
async function tryMention(win: Page, box: Locator): Promise<void> {
  const list = win.getByRole('listbox', { name: 'Gợi ý file' });
  const selected = list.getByRole('option', { selected: true });
  await box.fill('');
  await box.pressSequentially('xem @src/');
  await expect(list.getByRole('option')).toHaveText(['src/a.ts', 'src/b.ts']);
  await box.press('ArrowDown');
  await expect(selected).toHaveText('src/b.ts');
  await box.press('ArrowUp');
  await expect(selected).toHaveText('src/a.ts');
  await box.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(box).toHaveValue('xem @src/');
  await box.fill('');
  await box.pressSequentially('@');
  await expect(list).toBeVisible();
  await box.press('Backspace');
  await expect(list).toHaveCount(0);
  await expect(box).toHaveValue('');
  await box.pressSequentially('xem @src/');
  await expect(list).toBeVisible();
  await box.press('ArrowDown');
  await box.press('Enter');
  await expect(list).toHaveCount(0);
  await expect(box).toHaveValue('xem src/b.ts ');
}

test('T-12-73, F04 R4: gõ `@`, đổi dòng, Esc, chọn file ở hộp Session mới và ô chat → giao diện vẫn còn', async () => {
  const p = repoWithRemote('aidev mention ', { 'src/a.ts': 'export const a = 1;\n', 'src/b.ts': 'export const b = 1;\n' });
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev mention home ') });
  const errors: string[] = [];
  win.on('pageerror', (e) => errors.push(e.message));
  try {
    const projectId = await prepare(win, p.repo, ['assistant']);
    await win.keyboard.press('Control+N');
    const dlg = win.getByRole('dialog', { name: 'Session mới' });
    await dlg.getByRole('combobox', { name: 'Project' }).selectOption(projectId);
    await dlg.getByRole('radio', { name: /Chat/ }).check();
    await tryMention(win, dlg.getByRole('textbox', { name: 'Yêu cầu' }));
    await dlg.getByRole('button', { name: 'Bắt đầu' }).click();
    await expect(dlg).toBeHidden();
    const box = win.getByRole('textbox', { name: 'Tin nhắn' });
    await expect(box).toBeEnabled({ timeout: 60_000 });
    await tryMention(win, box);
    // Danh sách đang mở mà rời màn thì cũng không mất giao diện.
    await box.pressSequentially('@');
    await expect(win.getByRole('listbox', { name: 'Gợi ý file' })).toBeVisible();
    await win.keyboard.press('Control+3');
    await expect(win.locator('.shell-iconbar-button[data-screen="projects"]')).toHaveAttribute('aria-current', 'page');
    expect(errors).toEqual([]);
  } finally {
    await app.close();
  }
});
