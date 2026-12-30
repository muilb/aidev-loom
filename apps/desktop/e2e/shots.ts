/// <reference lib="dom" />
// Phần dùng chung để chụp và so ảnh chuẩn VI / JA của một màn hay hộp thoại (T-03-23, T-02-12, T-01-15), cùng cách với
// AC-16-10 ở phase1-exit.e2e.ts: luôn ghi PNG vào `test-results/screens/`; chỉ so với ảnh chuẩn trên CI (`CI=true`) hoặc
// khi `AIDEV_E2E_SHOTS=compare`. Ảnh chuẩn chỉ sinh trên runner windows-latest (`e2e.yml` với `update_screenshots`,
// e2e/README.md). Test có ảnh chuẩn gắn tag `SHOTS_TAG` để lệnh sinh ảnh (`--grep AC-16-10`) chạy cả test đó.
// File này không khớp `*.e2e.ts` nên Playwright không chạy nó như test.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { call } from './packaged.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const COMPARE = process.env['AIDEV_E2E_SHOTS'] === 'compare' || (process.env['CI'] === 'true' && process.env['AIDEV_E2E_SHOTS'] !== 'off');

/** Tag của test có ảnh chuẩn: `e2e:update-screenshots` lọc `--grep AC-16-10`, Playwright so cả tag nên test này được chọn. */
export const SHOTS_TAG = '@AC-16-10';
/** Đối số cho `launch`: ảnh cùng kích thước điểm ảnh trên mọi máy (máy dev hay để 125 %). */
export const SHOT_ARGS = ['--force-device-scale-factor=1'];
export const LANGS = ['vi', 'ja'] as const;
export type Lang = (typeof LANGS)[number];

/** Đổi ngôn ngữ giao diện qua cài đặt rồi mở lại trang (như `prepare`); trạng thái của engine giữ nguyên. */
export async function setLanguage(win: Page, lang: Lang): Promise<void> {
  await call(win, 'settings.update', { general: { language: lang } });
  await win.reload();
  await expect(win.locator('html')).toHaveAttribute('lang', lang);
}

/** Trạng thái chụp ổn định: chuột ở mép phải thanh trạng thái (không hover / tooltip), không focus ring, font đã nạp. */
export async function settle(win: Page): Promise<void> {
  await win.mouse.move(1270, 790);
  await win.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await expect(win.locator('.shell-tooltip')).toHaveCount(0);
  await win.evaluate(() => document.fonts.ready.then(() => undefined));
}

/**
 * Đặt một dải báo ở đầu khung chính (cùng lớp CSS với "session bị gián đoạn") rồi kiểm màn đang mở thấp đi vừa đúng, đáy màn trùng đáy
 * khung (F16 §4, F17 §5). Trang chỉ cuộn khi nội dung của màn dài hơn chỗ còn lại; `fits` = màn tự cuộn bên trong nên trang không cuộn chút nào.
 */
export async function withBanner(win: Page, screen: string, { fits, run }: { fits: boolean; run?: () => Promise<void> }): Promise<void> {
  const main = win.locator('.shell-main');
  await main.evaluate((el) => el.prepend(Object.assign(document.createElement('div'), { className: 'shell-banner', id: 'e2e-banner', textContent: 'E2E: 1 session' })));
  const { below, scroll } = await main.evaluate((el) => {
    const open = [...el.querySelectorAll<HTMLElement>('.shell-screen')].find((s) => !s.hidden);
    return { below: Math.round((open?.getBoundingClientRect().bottom ?? Infinity) - el.getBoundingClientRect().bottom), scroll: el.scrollHeight - el.clientHeight };
  });
  expect(below, `màn ${screen}: có dải báo thì đáy màn lọt xuống dưới khung`).toBe(0);
  if (fits) expect(scroll, `màn ${screen}: có dải báo thì trang cuộn thêm`).toBe(0);
  await run?.();
  await main.evaluate(() => document.getElementById('e2e-banner')?.remove());
}

export interface ShotOptions {
  /** Vùng đổi theo lần chạy, che khi so ảnh (thêm vào `<time>` và `[data-volatile]`). */
  mask?: Locator[];
  /** Giữ focus hiện tại (hộp thoại: bỏ focus có thể làm đổi nội dung). Mặc định bỏ focus trước khi chụp. */
  keepFocus?: boolean;
}

/**
 * Chụp cả cửa sổ thành `<lang>-<name>.png`: ghi vào `test-results/screens/<file test>/` và gắn vào báo cáo (xem được ở
 * artifact `e2e-screens`); trên CI so với ảnh chuẩn `e2e/__screenshots__/<file test>/<lang>-<name>.png` (soft).
 */
export async function shot(win: Page, lang: Lang, name: string, o: ShotOptions = {}): Promise<void> {
  if (o.keepFocus) await win.mouse.move(1270, 790);
  else await settle(win);
  const file = `${lang}-${name}.png`;
  const out = path.join(ROOT, 'test-results', 'screens', path.basename(test.info().file), file);
  await win.screenshot({ path: out, animations: 'disabled', caret: 'hide' });
  test.info().attachments.push({ name: file, contentType: 'image/png', path: out });
  if (!COMPARE) return;
  // "bây giờ" hay "1 phút trước" dài khác nhau, che thì vệt che cũng khác: ẩn hẳn. Đặt qua CSSOM vì CSP chặn thẻ `<style>`.
  const ago = win.locator('.statusbar-item [data-volatile]');
  const show = (display: string) => ago.evaluateAll((els, d) => els.forEach((el) => ((el as HTMLElement).style.display = d)), display);
  await show('none');
  await expect.soft(win, `ảnh ${file} khác ảnh chuẩn`).toHaveScreenshot(file, {
    animations: 'disabled', caret: 'hide', mask: [win.locator('time'), win.locator('[data-volatile]'), ...(o.mask ?? [])],
  });
  await show('');
}
