/// <reference lib="dom" />
// T-17-33: bảng việc nhóm mức 0 trên bản đóng gói (F17), từ nhập mã mời tới "Chờ review". Trạm thật ở tiến trình riêng (`station.ts`),
// app nối bằng HTTPS và cất khoá máy thật; agent, `gh` giả và remote bare như `implement.e2e.ts`. Mọi bước của người dùng đi qua UI; chỉ
// phần chuẩn bị (vai trò, tin cậy lệnh) gọi API.
import fs from 'node:fs';
import path from 'node:path';
import { type Page, expect, test } from '@playwright/test';
import { call, cleanupTmp, fakeGh, launch, openProjectTab, prepare, repoWithRemote, sessionIds, tmp } from './packaged.ts';
import { startStation } from './station.ts';

const PR_URL = 'https://github.example/o/r/pull/42';
const REQUEST = 'E2E bảng việc: thêm ok.txt';
const SCRIPT = `schema: aidev/fake-script@1
steps:
  plan:
    - text: "Plan E2E: thêm ok.txt"
  code:
    - text: "E2E đã thêm ok.txt"
      files:
        ok.txt: "ok\\n"
`;

test.describe.configure({ timeout: 300_000 });
test.afterAll(cleanupTmp);

const board = async (win: Page) => {
  await win.keyboard.press('Control+6');
  await expect(win.locator('.shell-iconbar-button[data-screen="board"]')).toHaveAttribute('aria-current', 'page');
  await expect(win.getByRole('heading', { level: 1, name: 'Bảng việc' })).toBeVisible();
};
/** Mở màn Bảng việc rồi chọn project ở sidebar. */
const boardOf = async (win: Page, projectId: string) => {
  await board(win);
  await win.getByRole('combobox', { name: 'Project của màn này' }).selectOption(projectId);
};
const column = (win: Page, name: string) => win.getByRole('region', { name: new RegExp(`^${name} \\d+$`) });

test('AC-17-20, AC-17-34, AC-17-35: nối trạm bằng mã mời, mở lại app vẫn nối; nhận một thẻ, bấm "Bắt đầu", duyệt → thẻ sang "Chờ review" kèm PR', async () => {
  const p = repoWithRemote('aidev bang viec ', {
    '.aidev/checks.yaml': 'schema: aidev/checks@1\nchecks:\n  unit: { run: "git ls-files --error-unmatch ok.txt", timeout: 60 }\n',
    'a.ts': 'export const a = 1;\n',
  });
  const scriptFile = path.join(tmp('aidev-script-'), 'script.yaml');
  fs.writeFileSync(scriptFile, SCRIPT);
  const env = { AIDEV_HOME: tmp('aidev bang viec home '), AIDEV_E2E_FAKE_SCRIPT: scriptFile, AIDEV_E2E_GH: fakeGh(PR_URL).ghPath, GH_CONFIG_DIR: tmp('aidev-gh-config-') };
  const station = await startStation('Trạm E2E');
  let { app, win } = await launch(env);
  try {
    const projectId = await prepare(win, p.repo, ['planner', 'implementer']);

    await test.step('AC-17-35: chưa nối thì màn Bảng việc hướng dẫn nối, có nút mở Settings › Trạm', async () => {
      await board(win);
      await win.getByRole('button', { name: 'Mở Settings › Trạm' }).click();
      await expect(win.getByRole('heading', { name: 'Nối trạm' })).toBeVisible();
    });

    await test.step('AC-17-20, AC-17-34: đọc dấu, xác nhận, rồi mới có ô mã mời', async () => {
      await expect(win.getByText('Mức nhận việc')).toHaveCount(0);
      await win.getByRole('textbox', { name: 'Địa chỉ trạm' }).fill(station.address);
      await win.getByRole('button', { name: 'Đọc dấu nhận dạng' }).click();
      const cert = win.getByRole('group', { name: 'So dấu nhận dạng của trạm' });
      expect((await cert.locator('code').innerText()).replace(/\s/g, '')).toBe(station.fingerprint);
      await expect(win.getByRole('textbox', { name: 'Mã mời' })).toHaveCount(0);
      await cert.getByRole('button', { name: 'Khớp, xác nhận dấu này' }).click();
      await win.getByRole('textbox', { name: 'Mã mời' }).fill(station.invite('An'));
      await win.getByRole('textbox', { name: 'Tên máy này' }).fill('May-E2E');
      await win.getByRole('button', { name: 'Nối trạm' }).click();
      await expect(win.getByRole('status').filter({ hasText: /^Đã nối$/ })).toBeVisible();
      expect(station.devices()).toContain('An · May-E2E');
    });

    await test.step('AC-17-34: lưu giá trị của máy này', async () => {
      await win.getByLabel('Số việc cùng lúc').fill('2');
      await win.locator('form').filter({ has: win.getByLabel('Số việc cùng lúc') }).getByRole('button', { name: 'Lưu', exact: true }).click();
      await expect.poll(async () => (await call<{ board?: { maxSessions?: number } }>(win, 'settings.get', {})).board?.maxSessions).toBe(2);
    });

    await test.step('ghép project ở Projects › Tổng quan', async () => {
      await openProjectTab(win, path.basename(p.repo), 'Tổng quan');
      await win.getByRole('textbox', { name: 'Mã project' }).fill('WEB');
      await win.getByRole('button', { name: 'Tạo và ghép' }).click();
      await expect(win.getByText(/^Đã ghép với .+ \(WEB\) trên trạm\.$/)).toBeVisible();
    });

    await test.step('mở sprint, thêm việc, chuyển sang "Sẵn sàng"', async () => {
      await boardOf(win, projectId);
      await win.getByRole('button', { name: 'Mở sprint…' }).click();
      const dlg = win.getByRole('dialog', { name: 'Mở sprint' });
      await dlg.getByRole('textbox', { name: 'Tên sprint' }).fill('Sprint 1');
      await dlg.getByRole('button', { name: 'Mở sprint' }).click();
      await expect(dlg).toBeHidden();
      await win.getByRole('button', { name: '+ Thêm việc' }).click();
      const form = win.getByRole('complementary', { name: 'Thêm việc' });
      await form.getByRole('textbox', { name: 'Tiêu đề' }).fill('Thêm ok.txt');
      await form.getByRole('textbox', { name: 'Yêu cầu' }).fill(REQUEST);
      await form.getByRole('textbox', { name: 'Điều kiện xong' }).fill('Có file ok.txt');
      await form.getByRole('combobox', { name: 'Người phụ trách' }).selectOption({ label: 'An' });
      await form.getByRole('combobox', { name: 'Cỡ' }).selectOption('S');
      await form.getByRole('button', { name: 'Lưu', exact: true }).click();
      await expect(column(win, 'Backlog').getByRole('button', { name: 'Thêm ok.txt' })).toBeVisible();
      await win.getByRole('button', { name: 'Chuyển WEB-1' }).click();
      await win.getByRole('menuitem', { name: 'Sẵn sàng' }).click();
      await expect(column(win, 'Sẵn sàng').getByRole('button', { name: 'Thêm ok.txt' })).toBeVisible();
    });

    await test.step('đọc chữ sẽ đưa cho agent rồi nhận', async () => {
      await win.getByRole('button', { name: 'Nhận các việc của tôi (1)' }).click();
      const list = win.getByRole('region', { name: 'Nhận các việc của tôi' });
      await expect(list).toContainText(REQUEST);
      await expect(list.getByRole('checkbox')).toBeChecked();
      await list.getByRole('button', { name: 'Nhận 1 việc' }).click();
      await expect(column(win, 'Sẵn sàng')).toContainText('phụ trách: An · đã nhận');
    });

    await app.close();
    ({ app, win } = await launch(env));

    await test.step('AC-17-20, AC-17-34: mở lại app thì nối luôn, giá trị còn, khoá máy không hiện; thẻ đã nhận chưa tự chạy', async () => {
      await boardOf(win, projectId);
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
      await boardOf(win, projectId);
      await column(win, 'Sẵn sàng').getByRole('button', { name: 'Thêm ok.txt' }).click();
      const card = win.getByRole('complementary', { name: 'WEB-1 Thêm ok.txt' });
      await card.getByRole('button', { name: 'Bắt đầu' }).click();
      await expect(column(win, 'Đang làm').getByRole('button', { name: 'Thêm ok.txt' })).toBeVisible();
      await card.getByRole('button', { name: 'Mở session' }).click();
      const approval = win.getByRole('region', { name: 'Cần bạn · Duyệt thay đổi' });
      await expect(approval).toBeVisible({ timeout: 120_000 });
      await approval.getByRole('button', { name: /^Duyệt/ }).click();
      await boardOf(win, projectId);
      await expect(column(win, 'Chờ review').getByRole('button', { name: 'Thêm ok.txt' })).toBeVisible({ timeout: 120_000 });
      await column(win, 'Chờ review').getByRole('button', { name: 'Thêm ok.txt' }).click();
      await expect(card).toContainText(PR_URL);
      expect(await sessionIds(win, projectId)).toHaveLength(1);
    });
  } finally {
    await app.close();
    await station.stop();
  }
});
