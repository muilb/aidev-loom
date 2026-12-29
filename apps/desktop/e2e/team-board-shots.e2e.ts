/// <reference lib="dom" />
// Ảnh chuẩn VI / JA của màn Bảng việc và Settings › Trạm (F17, T-17-33) ở cửa sổ 1280×800 và 1920×1080. Trạm thật; chưa nhận thẻ
// nào nên không session nào chạy trong lúc chụp. Cách sinh và so ảnh: shots.ts, e2e/README.md.
import { type Page, expect, test } from '@playwright/test';
import { addReadyCard, boardSetup, joinStation, linkProject, openBoardOf, openSprint, openStationSettings } from './board-app.ts';
import { cleanupTmp, launch, prepare, setWindowSize } from './packaged.ts';
import { LANGS, SHOTS_TAG, SHOT_ARGS, setLanguage, shot } from './shots.ts';
import { startStation, stopStations } from './station.ts';

const SIZES = [[1280, 800], [1920, 1080]] as const;
const SCRIPT = 'schema: aidev/fake-script@1\nsteps:\n  plan:\n    - text: "không dùng tới"\n';

test.describe.configure({ timeout: 300_000 });
test.afterEach(stopStations);
test.afterAll(cleanupTmp);

/** Mở màn bằng phím và lớp CSS: chữ trên nút đổi theo ngôn ngữ đang chụp. */
async function showBoard(win: Page, projectId: string): Promise<void> {
  await win.keyboard.press('Control+6');
  await win.locator('.screen-project select').filter({ visible: true }).selectOption(projectId);
  await expect(win.locator('.bd-card')).toHaveCount(2);
}
async function showStation(win: Page): Promise<void> {
  await win.keyboard.press('Control+Comma');
  await win.locator('.st-nav .sh-nav-item').last().click();
  await expect(win.locator('.st-facts').filter({ visible: true })).toBeVisible();
}

/** Có dải báo ở đầu trang (như "session bị gián đoạn") thì đầu màn và các nút vẫn đứng yên: chỉ các cột thấp đi, trang không cuộn (F17 §5). */
async function checkBanner(win: Page): Promise<void> {
  const main = win.locator('.shell-main');
  await main.evaluate((el) => el.prepend(Object.assign(document.createElement('div'), { className: 'shell-banner', id: 'e2e-banner', textContent: 'Dải báo' })));
  expect(await main.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
  await main.evaluate(() => document.getElementById('e2e-banner')?.remove());
}

test('ảnh màn Bảng việc, khung chi tiết thẻ, Settings › Trạm ở hai cỡ cửa sổ', { tag: SHOTS_TAG }, async () => {
  const { repo, env } = boardSetup('aidev anh bang', SCRIPT);
  const station = await startStation('Trạm E2E');
  const { app, win } = await launch(env, SHOT_ARGS);
  try {
    const projectId = await prepare(win, repo, ['planner', 'implementer']);
    await openStationSettings(win);
    await joinStation(win, station, 'An', 'May-E2E');
    await linkProject(win, repo, 'WEB');
    await openBoardOf(win, projectId);
    await openSprint(win, 'Sprint 1', { from: '2027-01-04', to: '2027-01-15' });
    await addReadyCard(win, { code: 'WEB-1', title: 'Thêm bộ lọc theo ngày', request: 'Thêm ô lọc theo ngày ở màn đơn hàng.', assignee: 'An' });
    await addReadyCard(win, { code: 'WEB-2', title: 'Xuất danh sách đơn hàng ra CSV', request: 'Thêm nút xuất CSV.', assignee: 'An' });
    for (const lang of LANGS) {
      await setLanguage(win, lang);
      for (const [width, height] of SIZES) {
        await setWindowSize(app, win, width, height);
        await expect.poll(() => win.evaluate(() => window.innerWidth)).toBe(width);
        await showBoard(win, projectId);
        await checkBanner(win);
        await shot(win, lang, `board-${width}`);
        await win.locator('.bd-card-title').first().click();
        await expect(win.locator('.bd-panel')).toBeVisible();
        await shot(win, lang, `board-card-${width}`);
        await win.locator('.bd-panel').press('Escape');
        await expect(win.locator('.bd-panel')).toHaveCount(0);
        await showStation(win);
        await shot(win, lang, `station-${width}`);
        // Cửa sổ thấp thì nút Lưu nằm dưới đáy: phải cuộn bằng chuột tới được.
        const save = win.locator('.st-group').filter({ visible: true }).last().locator('.sh-btn-primary');
        if (height < 1000) {
          await win.mouse.move(700, 400);
          await win.mouse.wheel(0, 5000);
          await expect(save).toBeInViewport({ ratio: 1 });
          await shot(win, lang, `station-bottom-${width}`);
        } else await expect(save).toBeInViewport({ ratio: 1 });
      }
    }
  } finally {
    await app.close();
  }
});
