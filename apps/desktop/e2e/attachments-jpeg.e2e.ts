/// <reference lib="dom" />
// T-18-10, T-18-11 (F18) trên bản đóng gói E2E: ảnh JPEG do cửa sổ thật vẽ lại đi qua engine thật, ở hộp Session mới và ở chat
// (provider giả, không mạng). Bộ vẽ của Chromium và phần kiểm ảnh của engine là hai mã khác nhau, nên chỉ ở đây mới biết chúng khớp.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { AttachmentRef, SessionDetail } from '@aidev/contracts';
import type { Locator, Page } from '@playwright/test';
import { call, cleanupTmp, launch, tmp } from './packaged.ts';
import { type Lang, setLanguage, settle, SHOT_ARGS } from './shots.ts';

const REQUEST = 'Nút Gửi bị lệch';
const SCREENS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'test-results', 'screens', 'attachments-jpeg.e2e.ts');
const LARGE = { chain: [{ provider: 'fake', model: 'large' }] };

/** Ảnh JPEG 3 000 × 1 500, lớn hơn trần cạnh nên chắc chắn phải vẽ lại nhỏ đi. */
async function photo(win: Page, name: string) {
  const base64 = await win.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 3000, height: 1500 });
    const g = canvas.getContext('2d') as CanvasRenderingContext2D;
    const paint = g.createLinearGradient(0, 0, 3000, 1500);
    paint.addColorStop(0, '#36c');
    paint.addColorStop(1, '#fc3');
    g.fillStyle = paint;
    g.fillRect(0, 0, 3000, 1500);
    return canvas.toDataURL('image/jpeg', 0.95).split(',')[1] as string;
  });
  return { name, mimeType: 'image/jpeg', buffer: Buffer.from(base64, 'base64') };
}
const log = { name: 'nhat-ky.txt', mimeType: 'text/plain', buffer: Buffer.from('dòng 1\ndòng 2\n') };

/** Đính kèm engine đang giữ: đúng loại, đúng cỡ, và phần đầu file đúng là JPEG. */
async function expectKept(win: Page, refs: readonly AttachmentRef[] | undefined, image: string): Promise<void> {
  expect(refs?.map(({ name, kind, state }) => ({ name, kind, state }))).toEqual([
    { name: image, kind: 'image', state: 'kept' },
    { name: log.name, kind: 'text', state: 'kept' },
  ]);
  const got = await win.evaluate(async (id) => {
    const out = (await (window as unknown as { aidev: { call(n: string, i: unknown): Promise<unknown> } }).aidev.call('attachment.get', { id })) as {
      attachment: { mediaType: string; width: number; height: number };
      data: Uint8Array;
    };
    const { mediaType, width, height } = out.attachment;
    return { mediaType, width, height, start: [...out.data.slice(0, 3)] };
  }, refs?.[0]?.id);
  expect(got).toEqual({ mediaType: 'image/jpeg', width: 2576, height: 1288, start: [0xff, 0xd8, 0xff] });
}

/** Ảnh sáng và tối chỉ để xem ở artifact `e2e-screens`, không so với ảnh chuẩn. */
async function pictures(win: Page, name: string): Promise<void> {
  for (const colorScheme of ['light', 'dark'] as const) {
    await win.emulateMedia({ colorScheme });
    await settle(win);
    await win.screenshot({ path: path.join(SCREENS, `${name}-${colorScheme}.png`), animations: 'disabled', caret: 'hide' });
  }
}

const session = (win: Page, sessionId: string) => call<SessionDetail>(win, 'session.get', { sessionId });
const chatId = async (win: Page): Promise<string> => {
  const { items } = await call<{ items: { id: string }[] }>(win, 'chat.list', {});
  expect(items).toHaveLength(1);
  return items[0]?.id as string;
};

/** Gõ chữ, chọn một ảnh và một file chữ ở `area`, chờ engine nhận đủ. */
async function attach(win: Page, area: Locator, image: string, words: string): Promise<void> {
  await area.locator('textarea').first().fill(words);
  await area.locator('input[type=file]').setInputFiles([await photo(win, image), log]);
  await expect(area.locator('.att-chip[data-status=ready]')).toHaveCount(2);
}

test.describe.configure({ timeout: 240_000 });
test.afterAll(cleanupTmp);

test('AC-18-03, AC-18-18: ảnh JPEG và file chữ đi từ hộp Session mới, rồi từ ô chat, tới engine và hiện lại trong hội thoại', async () => {
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev dinh kem home ') }, SHOT_ARGS);
  const dlg = win.getByRole('dialog').filter({ has: win.locator('.ns-start') });
  const composer = win.locator('.ch-composer');
  try {
    await call(win, 'settings.update', { general: { theme: 'system' }, agents: { roles: { assistant: LARGE } } });
    for (const lang of ['ja', 'vi'] satisfies Lang[]) {
      await setLanguage(win, lang);
      await win.keyboard.press('Control+N');
      await attach(win, dlg, 'man-hinh.jpg', REQUEST);
      await expect(dlg.locator('button.ns-start')).toHaveAttribute('aria-disabled', 'false');
      await pictures(win, `session-moi-${lang}`);
      if (lang === 'ja') await win.keyboard.press('Escape');
    }
    await dlg.locator('button.ns-start').click();
    await expect(dlg).toHaveCount(0);
    await expect(composer).toBeVisible();
    const id = await chatId(win);
    await expect.poll(async () => (await session(win, id)).waitingFor, { timeout: 60_000 }).toBe('input');
    await expectKept(win, (await session(win, id)).attachments, 'man-hinh.jpg');

    for (const lang of ['ja', 'vi'] satisfies Lang[]) {
      await setLanguage(win, lang);
      await attach(win, composer, 'lan-hai.jpg', 'Xem thêm ảnh này');
      await pictures(win, `chat-${lang}`);
    }
    await composer.locator('textarea').press('Enter');
    await expect(composer.locator('.att-chip')).toHaveCount(0);
    await expect.poll(async () => (await session(win, id)).attachments?.length, { timeout: 60_000 }).toBe(4);
    await expect.poll(async () => (await session(win, id)).waitingFor, { timeout: 60_000 }).toBe('input');
    // Danh sách của session xếp tin mới trước.
    await expectKept(win, (await session(win, id)).attachments?.slice(0, 2), 'lan-hai.jpg');

    // Mở lại trang: file đã gửi đọc lại từ engine, ảnh nhỏ vẽ được.
    await win.reload();
    const sent = win.getByRole('log').locator('img');
    await expect(sent).toHaveCount(2);
    await expect.poll(() => sent.evaluateAll((all) => all.every((i) => (i as HTMLImageElement).naturalWidth === 2576))).toBe(true);
  } finally {
    await app.close();
  }
});
