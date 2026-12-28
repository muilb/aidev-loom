/// <reference lib="dom" />
// T-02-12: hộp thoại Session mới (F02) trên bản đóng gói E2E, engine thật + git thật, provider giả, repo có remote bare
// cục bộ (plan F10 Q8, không mạng). Mọi thao tác của AC đi qua hộp thoại; phần chuẩn bị (vai trò → fake, trần budget,
// tin cậy) gọi API như các E2E khác.
// - AC-02-05: workflow `workspace: worktree`, không project → Bắt đầu tắt, có lý do.
// - AC-02-02: workflow `fix-ticket` của project (tham số `ticket` có pattern), nhập `abc` → lỗi tại trường, không tạo session.
// - AC-02-14: trần token 2M; 3M → lỗi tại trường budget, Bắt đầu tắt; 1M → snapshot session có budget 1M.
// - AC-02-01: `implement` + yêu cầu → session đúng request / workflow / tiêu đề, tự chạy tới bước đầu.
// - AC-02-12, AC-02-13: đồng đội đẩy commit đổi `.aidev/` → base mặc định `origin/main @ <sha mới>`, base local
//   `main @ <sha cũ>` kèm "cấu hình khác bản nhóm"; project cần tin cậy lại → Bắt đầu tắt, lý do có nút mở màn tin cậy.
// Ảnh chuẩn VI / JA của hộp thoại (phần đầu và phần Xem trước): shots.ts, sinh bằng `e2e.yml` với `update_screenshots`.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { call, callError, cleanupTmp, git, launch, prepare, repoWithRemote, sessionIds, stepStates, tmp, trustWorkflow } from './packaged.ts';
import { SHOTS_TAG, SHOT_ARGS, setLanguage, shot } from './shots.ts';

const REQUEST = 'Thêm validate email';
const IMPLEMENT = /^Thực hiện một thay đổi/;
const FIX_TICKET = `schema: aidev/workflow@1
id: fix-ticket
title: Sửa theo ticket
input: { request: required }
params:
  ticket: { type: string, required: true, pattern: "^[A-Z]+-[0-9]+$", label: "Ticket" }
workspace: worktree
steps:
  - id: xem
    uses: agent
    with: { role: planner, profile: read-only, prompt: "Đọc ticket {{params.ticket}}." }
`;
const checks = (run: string) => `schema: aidev/checks@1\nchecks:\n  unit: { run: "${run}", timeout: 60 }\n`;
/** Trần từng session: token 2M (AC-02-14); lượt và phút giữ mức mặc định của app. */
const CAP_2M = { budget: { session: { tokens: 2_000_000, turns: 200, minutes: 240 } } };

const dialog = (win: Page) => win.getByRole('dialog').filter({ has: win.locator('.ns-start') });
const start = (dlg: Locator) => dlg.locator('button.ns-start');
/** Mở hộp thoại, chọn project + workflow (theo tiêu đề), nhập yêu cầu. Bộ chọn không phụ thuộc ngôn ngữ giao diện. */
async function openDialog(win: Page, projectId: string, workflow: RegExp, request: string): Promise<Locator> {
  await win.keyboard.press('Control+N');
  const dlg = dialog(win);
  await dlg.getByRole('combobox').first().selectOption(projectId);
  await dlg.getByRole('radio', { name: workflow }).check();
  await dlg.locator('textarea').first().fill(request);
  return dlg;
}
/** Mở phần Xem trước và chờ nạp xong (có danh sách bước). */
async function openPreview(dlg: Locator): Promise<Locator> {
  const preview = dlg.locator('details').filter({ has: dlg.page().locator('dl') });
  if (!(await preview.evaluate((d) => (d as HTMLDetailsElement).open))) await preview.locator('summary').click();
  await expect(preview.locator('dl ol li').first()).toBeVisible();
  return preview;
}

// Khởi động exe dưới Playwright mất tới ~30 s trên máy dev; fetch + worktree thêm vài chục giây.
test.describe.configure({ timeout: 240_000 });
test.afterAll(cleanupTmp);

test('T-02-12, AC-02-01, AC-02-02, AC-02-05, AC-02-14: không project, `fix-ticket` sai pattern, budget 3M / 1M với trần 2M, `implement` chạy tới bước đầu; ảnh hộp thoại VI/JA', { tag: SHOTS_TAG }, async () => {
  const p = repoWithRemote('aidev ns ', { '.aidev/checks.yaml': checks('git --version'), '.aidev/workflows/fix-ticket.yaml': FIX_TICKET, 'a.ts': 'export const a = 1;\n' });
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev ns home ') }, SHOT_ARGS);
  try {
    const projectId = await prepare(win, p.repo, ['planner', 'implementer'], CAP_2M);
    await trustWorkflow(win, projectId, 'fix-ticket');

    // AC-02-05: `implement` cần worktree, chọn "Không có project" → Bắt đầu tắt, lý do nằm cạnh nút.
    let dlg = await openDialog(win, '', IMPLEMENT, REQUEST);
    await expect(start(dlg)).toHaveAttribute('aria-disabled', 'true');
    await expect(start(dlg)).toHaveAccessibleDescription('Workflow này cần một project.');

    // AC-02-02: `fix-ticket`, `ticket` = abc → lỗi ở đúng trường, Bắt đầu tắt, bấm cũng không tạo session; ABC-12 → hết lỗi.
    await dlg.getByRole('combobox', { name: 'Project' }).selectOption(projectId);
    await dlg.getByRole('radio', { name: /^Sửa theo ticket/ }).check();
    const ticket = dlg.getByRole('textbox', { name: /^Ticket/ });
    await ticket.fill('abc');
    await expect(ticket).toHaveAttribute('aria-invalid', 'true');
    await expect(ticket).toHaveAccessibleDescription(/Giá trị không đúng mẫu\./);
    await expect(start(dlg)).toHaveAttribute('aria-disabled', 'true');
    await start(dlg).click({ force: true });
    await expect(dlg).toBeVisible();
    await ticket.fill('ABC-12');
    await expect(ticket).toHaveAttribute('aria-invalid', 'false');
    await expect(start(dlg)).toHaveAttribute('aria-disabled', 'false');
    expect(await sessionIds(win, projectId)).toEqual([]);
    await win.keyboard.press('Escape');
    await expect(dlg).toBeHidden();

    // Ảnh chuẩn JA rồi VI: `implement`, phần đầu hộp thoại rồi cuộn tới hết Xem trước. Dòng base (sha, "fetch … trước") đổi theo lần chạy nên che.
    for (const lang of ['ja', 'vi'] as const) {
      await setLanguage(win, lang);
      dlg = await openDialog(win, projectId, IMPLEMENT, REQUEST);
      const preview = await openPreview(dlg);
      await expect(start(dlg)).toHaveAttribute('aria-disabled', 'false');
      const mask = [preview.locator('fieldset p').filter({ has: win.locator('code') })];
      await shot(win, lang, 'new-session', { keepFocus: true, mask });
      await preview.locator('dl').evaluate((el) => el.scrollIntoView({ block: 'end' }));
      await shot(win, lang, 'new-session-preview', { keepFocus: true, mask });
      if (lang === 'ja') {
        await win.keyboard.press('Escape');
        await expect(dlg).toBeHidden();
      }
    }

    // AC-02-14: trần 2M hiện cạnh ô Token; 3M → lỗi tại ô, Bắt đầu tắt, không tạo session.
    const tokens = dlg.getByRole('textbox', { name: 'Token' });
    await expect(tokens).toHaveAccessibleDescription(/Trần: 2\.000\.000/);
    await tokens.fill('3000000');
    await expect(tokens).toHaveAttribute('aria-invalid', 'true');
    await expect(tokens).toHaveAccessibleDescription(/Vượt trần 2\.000\.000\./);
    await expect(start(dlg)).toHaveAttribute('aria-disabled', 'true');
    await expect(start(dlg)).toHaveAccessibleDescription('Budget vượt trần hoặc không hợp lệ (xem phần Xem trước).');
    await start(dlg).click({ force: true });
    await expect(dlg).toBeVisible();
    expect(await sessionIds(win, projectId)).toEqual([]);

    // AC-02-14 + AC-02-01: 1M → Bắt đầu → session đúng request / workflow / tiêu đề, budget 1M, tự chạy tới bước đầu `plan`.
    await tokens.fill('1000000');
    await expect(start(dlg)).toHaveAttribute('aria-disabled', 'false');
    await start(dlg).click();
    await expect(dlg).toBeHidden();
    await expect.poll(() => sessionIds(win, projectId), { timeout: 30_000 }).toHaveLength(1);
    const [sessionId = ''] = await sessionIds(win, projectId);
    type Detail = { request: string; title: string; workflow: { id: string }; budget: { tokens: number } };
    expect(await call<Detail>(win, 'session.get', { sessionId })).toMatchObject({ request: REQUEST, title: REQUEST, workflow: { id: 'implement' }, budget: { tokens: 1_000_000 } });
    await expect.poll(async () => (await stepStates(win, sessionId))['plan'], { timeout: 120_000 }).toBe('passed');
    await expect(win.getByRole('heading', { level: 2, name: REQUEST })).toBeVisible();
    await callError(win, 'session.cancel', { sessionId });
  } finally {
    await app.close();
  }
});

test('T-02-12, AC-02-12, AC-02-13: origin/main mới hơn main local → base remote / base local kèm "cấu hình khác bản nhóm"; project cần tin cậy lại → Bắt đầu tắt, lý do mở màn tin cậy', async () => {
  const p = repoWithRemote('aidev ns base ', { '.aidev/checks.yaml': checks('git --version'), 'README.md': '# e2e\n' });
  const oldSha = git(p.repo, 'rev-parse', 'main');
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev ns base home ') });
  try {
    const projectId = await prepare(win, p.repo, ['planner', 'implementer']);
    // Đồng đội đổi lệnh check trong `.aidev/` rồi đẩy lên `main` của remote; dev fetch, `main` local vẫn ở commit cũ.
    const mate = path.join(tmp('aidev ns mate '), 'mate');
    git(path.dirname(mate), 'clone', '-q', p.bare, mate);
    fs.writeFileSync(path.join(mate, '.aidev', 'checks.yaml'), checks('git status --short'));
    git(mate, 'commit', '-q', '-am', 'đổi lệnh unit');
    git(mate, 'push', '-q', 'origin', 'main');
    const newSha = git(mate, 'rev-parse', 'HEAD');
    await call(win, 'project.fetch', { projectId });
    expect(git(p.repo, 'rev-parse', 'main')).toBe(oldSha);
    expect(git(p.repo, 'rev-parse', 'origin/main')).toBe(newSha);

    // AC-02-13: Bắt đầu tắt, lý do tin cậy lại kèm nút mở màn tin cậy.
    const dlg = await openDialog(win, projectId, IMPLEMENT, 'E2E base');
    await expect(start(dlg)).toHaveAttribute('aria-disabled', 'true');
    await expect(start(dlg)).toHaveAccessibleDescription(/Project cần tin cậy lại trước khi chạy\./);
    const openTrust = dlg.getByRole('button', { name: 'Mở màn tin cậy' });
    await expect(openTrust).toBeVisible();

    // AC-02-12: Xem trước, base mặc định = bản nhóm ở sha mới; base local = sha cũ + nhãn cấu hình khác bản nhóm.
    const preview = await openPreview(dlg);
    const base = preview.getByRole('group', { name: 'Base' });
    await expect(base.getByRole('radio', { name: 'Mặc định (origin/main)' })).toBeChecked();
    await expect(base.locator('code')).toHaveText(`origin/main @ ${newSha.slice(0, 7)}`);
    await expect(base.getByText('cấu hình khác bản nhóm')).toHaveCount(0);
    await base.getByRole('radio', { name: 'Branch local' }).check();
    await base.getByRole('textbox', { name: 'Tên branch local' }).fill('main');
    await expect(base.locator('code')).toHaveText(`main @ ${oldSha.slice(0, 7)}`);
    await expect(base.getByText('cấu hình khác bản nhóm')).toBeVisible();

    // Nút ở lý do → Projects › Tổng quan của project, vùng Tin cậy.
    await openTrust.click();
    await expect(dlg).toBeHidden();
    await expect(win.locator('.shell-iconbar-button[data-screen="projects"]')).toHaveAttribute('aria-current', 'page');
    await expect(win.getByRole('tab', { name: 'Tổng quan', selected: true })).toBeVisible();
    await expect(win.getByRole('region', { name: 'Tin cậy' })).toBeVisible({ timeout: 30_000 });
    expect(await sessionIds(win, projectId)).toEqual([]);
  } finally {
    await app.close();
  }
});
