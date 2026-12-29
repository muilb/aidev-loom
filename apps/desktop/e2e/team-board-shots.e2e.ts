/// <reference lib="dom" />
// Ảnh chuẩn VI / JA của màn Bảng việc và Settings › Trạm (F17, T-17-33) ở cửa sổ 1280×800 và 1920×1080. Trạm thật; máy ở trạng thái tạm
// dừng và chưa nhận thẻ nào, nên không session nào chạy trong lúc chụp. Cách sinh và so ảnh: shots.ts, e2e/README.md.
import { type Page, expect, test } from '@playwright/test';
import { addReadyCard, boardSetup, joinStation, linkProject, openBoardOf, openSprint, openStationSettings } from './board-app.ts';
import { call, cleanupTmp, launch, prepare, setWindowSize } from './packaged.ts';
import { LANGS, SHOTS_TAG, SHOT_ARGS, setLanguage, shot } from './shots.ts';
import { startStation } from './station.ts';

const SIZES = [[1280, 800], [1920, 1080]] as const;
const SCRIPT = 'schema: aidev/fake-script@1\nsteps:\n  plan:\n    - text: "không dùng tới"\n';

test.describe.configure({ timeout: 300_000 });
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

test('ảnh màn Bảng việc, khung chi tiết thẻ, Settings › Trạm ở hai cỡ cửa sổ', { tag: SHOTS_TAG }, async () => {
  const { repo, env } = boardSetup('aidev anh bang', SCRIPT);
  const station = await startStation('Trạm E2E');
  const { app, win } = await launch(env, SHOT_ARGS);
  try {
    const projectId = await prepare(win, repo, ['planner', 'implementer']);
    await openStationSettings(win);
    await joinStation(win, station, 'An', 'May-E2E');
    await call(win, 'board.pause', {});
    await linkProject(win, repo, 'WEB');
    await openBoardOf(win, projectId);
    await openSprint(win, 'Sprint 1');
    await addReadyCard(win, { code: 'WEB-1', title: 'Thêm bộ lọc theo ngày', request: 'Thêm ô lọc theo ngày ở màn đơn hàng.', assignee: 'An' });
    await addReadyCard(win, { code: 'WEB-2', title: 'Xuất danh sách đơn hàng ra CSV', request: 'Thêm nút xuất CSV.', assignee: 'An' });
    for (const lang of LANGS) {
      await setLanguage(win, lang);
      for (const [width, height] of SIZES) {
        await setWindowSize(app, win, width, height);
        await expect.poll(() => win.evaluate(() => window.innerWidth)).toBe(width);
        await showBoard(win, projectId);
        // Ngày kết thúc sprint đổi theo ngày chạy.
        const mask = [win.locator('.bd-notice')];
        await shot(win, lang, `board-${width}`, { mask });
        await win.locator('.bd-card-title').first().click();
        await expect(win.locator('.bd-panel')).toBeVisible();
        await shot(win, lang, `board-card-${width}`, { mask });
        await win.locator('.bd-panel').press('Escape');
        await expect(win.locator('.bd-panel')).toHaveCount(0);
        await showStation(win);
        // Cổng, dấu nhận dạng và giờ đổi theo lần chạy.
        await shot(win, lang, `station-${width}`, { mask: [win.locator('.st-address input'), win.locator('.st-facts')] });
      }
    }
  } finally {
    await app.close();
    await station.stop();
  }
});
