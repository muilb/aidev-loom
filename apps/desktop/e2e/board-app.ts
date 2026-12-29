/// <reference lib="dom" />
// Phần dùng chung của E2E bảng việc (F17; T-17-33, T-17-43): repo có remote bare, `gh` giả, agent theo kịch bản, và các bước người dùng đi
// qua UI: nối trạm, ghép project, mở sprint, thêm thẻ, nhận thẻ. File này không khớp `*.e2e.ts` nên Playwright không chạy nó như test.
import fs from 'node:fs';
import path from 'node:path';
import { type Locator, type Page, expect } from '@playwright/test';
import { fakeGh, openProjectTab, repoWithRemote, tmp } from './packaged.ts';
import type { Station } from './station.ts';

export const PR_URL = 'https://github.example/o/r/pull/42';

/** Repo có check `unit` đòi `ok.txt`, và env của app với agent làm theo `script` (YAML `aidev/fake-script@1`). */
export function boardSetup(name: string, script: string) {
  const p = repoWithRemote(`${name} `, {
    '.aidev/checks.yaml': 'schema: aidev/checks@1\nchecks:\n  unit: { run: "git ls-files --error-unmatch ok.txt", timeout: 60 }\n',
    'a.ts': 'export const a = 1;\n',
  });
  const scriptFile = path.join(tmp('aidev-script-'), 'script.yaml');
  fs.writeFileSync(scriptFile, script);
  const gh = fakeGh(PR_URL);
  const env = { AIDEV_HOME: tmp(`${name} home `), AIDEV_E2E_FAKE_SCRIPT: scriptFile, AIDEV_E2E_GH: gh.ghPath, GH_CONFIG_DIR: tmp('aidev-gh-config-') };
  return { ...p, env, gh };
}

export const openBoard = async (win: Page): Promise<void> => {
  await win.keyboard.press('Control+6');
  await expect(win.locator('.shell-iconbar-button[data-screen="board"]')).toHaveAttribute('aria-current', 'page');
  await expect(win.getByRole('heading', { level: 1, name: 'Bảng việc' })).toBeVisible();
};
/** Mở màn Bảng việc rồi chọn project ở sidebar. */
export const openBoardOf = async (win: Page, projectId: string): Promise<void> => {
  await openBoard(win);
  await win.getByRole('combobox', { name: 'Project của màn này' }).selectOption(projectId);
};
export const column = (win: Page, name: string): Locator => win.getByRole('region', { name: new RegExp(`^${name} \\d+$`) });

/** Bấm "Mở Settings › Trạm" ở màn Bảng việc chưa nối. */
export async function openStationSettings(win: Page): Promise<void> {
  await openBoard(win);
  await win.getByRole('button', { name: 'Mở Settings › Trạm' }).click();
  await expect(win.getByRole('heading', { name: 'Nối trạm' })).toBeVisible();
}

/** Ở mục Trạm: đọc dấu, so với dấu trạm in ra, xác nhận, rồi mới có ô mã mời (R1). */
export async function joinStation(win: Page, station: Station, member: string, device: string): Promise<void> {
  await win.getByRole('textbox', { name: 'Địa chỉ trạm' }).fill(station.address);
  await win.getByRole('button', { name: 'Đọc dấu nhận dạng' }).click();
  const cert = win.getByRole('group', { name: 'So dấu nhận dạng của trạm' });
  expect((await cert.locator('code').innerText()).replace(/\s/g, '')).toBe(station.fingerprint);
  await expect(win.getByRole('textbox', { name: 'Mã mời' })).toHaveCount(0);
  await cert.getByRole('button', { name: 'Khớp, xác nhận dấu này' }).click();
  await win.getByRole('textbox', { name: 'Mã mời' }).fill(station.invite(member));
  await win.getByRole('textbox', { name: 'Tên máy này' }).fill(device);
  await win.getByRole('button', { name: 'Nối trạm' }).click();
  await expect(win.getByRole('status').filter({ hasText: /^Đã nối$/ })).toBeVisible();
  expect(station.devices()).toContain(`${member} · ${device}`);
}

/** Tạo project `key` trên trạm và ghép ở Projects › Tổng quan. */
export async function linkProject(win: Page, repo: string, key: string): Promise<void> {
  await openProjectTab(win, path.basename(repo), 'Tổng quan');
  await win.getByRole('textbox', { name: 'Mã project' }).fill(key);
  await win.getByRole('button', { name: 'Tạo và ghép' }).click();
  await expect(win.getByText(new RegExp(`^Đã ghép với .+ \\(${key}\\) trên trạm\\.$`))).toBeVisible();
}

/** `days`: ngày cố định `YYYY-MM-DD`; vắng thì theo gợi ý của app (từ hôm nay). */
export async function openSprint(win: Page, name: string, days?: { from: string; to: string }): Promise<void> {
  await win.getByRole('button', { name: 'Mở sprint…' }).click();
  const dlg = win.getByRole('dialog', { name: 'Mở sprint' });
  await dlg.getByRole('textbox', { name: 'Tên sprint' }).fill(name);
  if (days) {
    await dlg.getByLabel('Ngày bắt đầu').fill(days.from);
    await dlg.getByLabel('Ngày kết thúc').fill(days.to);
  }
  await dlg.getByRole('button', { name: 'Mở sprint' }).click();
  await expect(dlg).toBeHidden();
}

/** Thêm một thẻ cỡ S giao cho `assignee`, rồi chuyển sang "Sẵn sàng". `code` là số việc trạm sẽ cấp, ví dụ `WEB-1`. */
export async function addReadyCard(win: Page, card: { code: string; title: string; request: string; assignee: string }): Promise<void> {
  await win.getByRole('button', { name: '+ Thêm việc' }).click();
  const form = win.getByRole('complementary', { name: 'Thêm việc' });
  await form.getByRole('textbox', { name: 'Tiêu đề' }).fill(card.title);
  await form.getByRole('textbox', { name: 'Yêu cầu' }).fill(card.request);
  await form.getByRole('textbox', { name: 'Điều kiện xong' }).fill('Có file ok.txt');
  await form.getByRole('combobox', { name: 'Người phụ trách' }).selectOption({ label: card.assignee });
  await form.getByRole('combobox', { name: 'Cỡ' }).selectOption('S');
  await form.getByRole('button', { name: 'Lưu', exact: true }).click();
  await expect(column(win, 'Backlog').getByRole('button', { name: card.title })).toBeVisible();
  await win.getByRole('button', { name: `Chuyển ${card.code}` }).click();
  await win.getByRole('menuitem', { name: 'Sẵn sàng' }).click();
  await expect(column(win, 'Sẵn sàng').getByRole('button', { name: card.title })).toBeVisible();
}

/** "Nhận các việc của tôi": đủ `requests.length` thẻ, thấy chữ sẽ đưa cho agent, rồi nhận hết một lần. */
export async function acceptAll(win: Page, requests: readonly string[]): Promise<void> {
  await win.getByRole('button', { name: `Nhận các việc của tôi (${requests.length})` }).click();
  const list = win.getByRole('region', { name: 'Nhận các việc của tôi' });
  for (const request of requests) await expect(list).toContainText(request);
  for (const box of await list.getByRole('checkbox').all()) await expect(box).toBeChecked();
  await list.getByRole('button', { name: `Nhận ${requests.length} việc` }).click();
  await expect(list).toBeHidden();
}
