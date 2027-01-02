/// <reference lib="dom" />
// T-17-33: bảng việc nhóm mức 0 trên bản đóng gói (F17), từ nhập mã mời tới "Chờ review". Trạm thật ở tiến trình riêng (`station.ts`),
// app nối bằng HTTPS và cất khoá máy thật; agent, `gh` giả và remote bare như `implement.e2e.ts`. Mọi bước của người dùng đi qua UI; chỉ
// phần chuẩn bị (vai trò, tin cậy lệnh) gọi API.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { PR_URL, acceptAll, addReadyCard, boardSetup, column, joinStation, linkProject, openBoardOf, openSprint, openStationSettings } from './board-app.ts';
import { call, cleanupTmp, launch, prepare, sessionIds } from './packaged.ts';
import { startStation, stopStations } from './station.ts';

const REQUEST = 'E2E bảng việc: thêm ok.txt';
const SCRIPT = `schema: aidev/fake-script@1
steps:
  ghi-nho: { text: "không có gì đáng ghi", structured: { notes: [] } }
  plan:
    - text: "Plan E2E: thêm ok.txt"
  code:
    - text: "E2E đã thêm ok.txt"
      files:
        ok.txt: "ok\\n"
`;

test.describe.configure({ timeout: 300_000 });
test.afterEach(stopStations);
test.afterAll(cleanupTmp);

test('AC-17-20, AC-17-34, AC-17-35: nối trạm bằng mã mời, mở lại app vẫn nối; nhận một thẻ, bấm "Bắt đầu", duyệt → thẻ sang "Chờ review" kèm PR', async () => {
  const { repo, env } = boardSetup('aidev bang viec', SCRIPT);
  const station = await startStation('Trạm E2E');
  let { app, win } = await launch(env);
  try {
    const projectId = await prepare(win, repo, ['planner', 'implementer']);

    await test.step('AC-17-35: chưa nối thì màn Bảng việc hướng dẫn nối, có nút mở Settings › Trạm', async () => {
      await openStationSettings(win);
    });

    await test.step('AC-17-20, AC-17-34: đọc dấu, xác nhận, rồi mới có ô mã mời', async () => {
      await expect(win.getByText('Mức nhận việc')).toHaveCount(0);
      await joinStation(win, station, 'An', 'May-E2E');
    });

    // Mức 0: máy không tự lấy thẻ, chỉ chạy khi người dùng bấm (mức 1 ở `team-board-auto.e2e.ts`).
    await test.step('AC-17-34: lưu giá trị của máy này', async () => {
      await win.getByRole('radio', { name: 'Chỉ chạy khi tôi bấm "Bắt đầu"' }).check();
      await win.getByLabel('Số việc cùng lúc').fill('2');
      await win.locator('form').filter({ has: win.getByLabel('Số việc cùng lúc') }).getByRole('button', { name: 'Lưu', exact: true }).click();
      await expect.poll(async () => (await call<{ board?: { maxSessions?: number } }>(win, 'settings.get', {})).board?.maxSessions).toBe(2);
    });

    await test.step('ghép project ở Projects › Tổng quan', async () => {
      await linkProject(win, repo, 'WEB');
    });

    await test.step('mở sprint, thêm việc, chuyển sang "Sẵn sàng"', async () => {
      await openBoardOf(win, projectId);
      await openSprint(win, 'Sprint 1');
      await addReadyCard(win, { code: 'WEB-1', title: 'Thêm ok.txt', request: REQUEST, assignee: 'An' });
    });

    await test.step('đọc chữ sẽ đưa cho agent rồi nhận', async () => {
      await acceptAll(win, [REQUEST]);
      await expect(column(win, 'Sẵn sàng')).toContainText('phụ trách: An · đã nhận');
    });

    await app.close();
    ({ app, win } = await launch(env));

    await test.step('AC-17-20, AC-17-34: mở lại app thì nối luôn, giá trị còn, khoá máy không hiện; thẻ đã nhận chưa tự chạy', async () => {
      await openBoardOf(win, projectId);
      await expect(column(win, 'Sẵn sàng')).toContainText('phụ trách: An · đã nhận');
      expect(await sessionIds(win, projectId)).toEqual([]);
      await win.getByRole('button', { name: 'Settings', exact: true }).click();
      await win.getByRole('button', { name: 'Trạm', exact: true }).click();
      await expect(win.getByRole('status').filter({ hasText: /^Đã nối$/ })).toBeVisible();
      await expect(win.getByRole('textbox', { name: 'Địa chỉ trạm' })).toHaveValue(station.address);
      await expect(win.getByLabel('Số việc cùng lúc')).toHaveValue('2');
      const shown = (await win.content()) + JSON.stringify(await call(win, 'settings.get', {}));
      expect(shown).not.toContain('aidst_');
      expect(fs.readFileSync(path.join(env.AIDEV_HOME, 'station-key.json'), 'utf8')).not.toContain('aidst_');
      expect(station.devices().trim().split('\n')).toHaveLength(1);
    });

    await test.step('bấm "Bắt đầu" → duyệt → "Chờ review" kèm link PR', async () => {
      await openBoardOf(win, projectId);
      await column(win, 'Sẵn sàng').getByRole('button', { name: 'Thêm ok.txt' }).click();
      const card = win.getByRole('complementary', { name: 'WEB-1 Thêm ok.txt' });
      await card.getByRole('button', { name: 'Bắt đầu' }).click();
      await expect(column(win, 'Đang làm').getByRole('button', { name: 'Thêm ok.txt' })).toBeVisible();
      await card.getByRole('button', { name: 'Mở session' }).click();
      const approval = win.getByRole('region', { name: 'Cần bạn · Duyệt thay đổi' });
      await expect(approval).toBeVisible({ timeout: 120_000 });
      await approval.getByRole('button', { name: /^Duyệt/ }).click();
      await openBoardOf(win, projectId);
      await expect(column(win, 'Chờ review').getByRole('button', { name: 'Thêm ok.txt' })).toBeVisible({ timeout: 120_000 });
      await column(win, 'Chờ review').getByRole('button', { name: 'Thêm ok.txt' }).click();
      await expect(card).toContainText(PR_URL);
      expect(await sessionIds(win, projectId)).toHaveLength(1);
    });
  } finally {
    await app.close();
  }
});
