/// <reference lib="dom" />
// T-01-15: sidebar Sessions (F01) trên bản đóng gói E2E, engine thật + git thật, provider giả theo kịch bản, remote bare
// cục bộ + `gh` giả (plan F10 Q8, không mạng).
// - AC-01-13: session `implement` đã có PR → menu của dòng session có "Mở PR" (main chỉ nhận URL `https://`; bản E2E ghi
//   lại URL, không mở trình duyệt) và "Sao chép tên branch" chép đúng `aidev/<user>/<seq>-<slug>`.
// - AC-01-10: đồng đội đổi lệnh check trên remote, dev fetch → thư mục project hiện ⚠ kèm lý do "cần tin cậy lại";
//   bấm ⚠ → màn Projects, đúng project, tab Tổng quan.
// Giao diện mặc định của cây không đổi nên không thêm ảnh chuẩn (plan F01 §9).
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { type Hooks, call, cleanupTmp, fakeGh, git, launch, openProjectTab, prepare, repoWithRemote, tmp } from './packaged.ts';

const NAME = 'repo e2e';
const TITLE = 'Phiên có PR';
const PR_URL = 'https://github.example/o/r/pull/15';
const SCRIPT = `schema: aidev/fake-script@1
steps:
  ghi-nho: { text: "không có gì đáng ghi", structured: { notes: [] } }
  plan:
    - text: "Plan E2E: sửa a.ts"
  code:
    - text: "E2E đã sửa a.ts"
      files:
        a.ts: "export const a = 2;\\n"
`;
const checks = (run: string) => `schema: aidev/checks@1\nchecks:\n  unit: { run: "${run}", timeout: 60 }\n`;

type Detail = { seq: number; state: string; git?: { branch: string; prUrl: string | null } | null };
const detail = (win: Page, sessionId: string): Promise<Detail> => call<Detail>(win, 'session.get', { sessionId });
const row = (win: Page) => win.locator('.shell-sidebar').getByRole('treeitem', { name: new RegExp(TITLE) }).first();
/** Mở menu của dòng session bằng chuột phải, bấm mục `item`. */
async function pick(win: Page, item: string): Promise<void> {
  await row(win).click({ button: 'right' });
  const menu = win.getByRole('menu', { name: `Thao tác cho ${TITLE}` });
  await menu.getByRole('menuitem', { name: item, exact: true }).click();
  await expect(menu).toBeHidden();
}

// Khởi động exe dưới Playwright mất tới ~30 s trên máy dev; worktree + check + push + fetch thêm vài chục giây.
test.describe.configure({ timeout: 300_000 });
test.afterAll(cleanupTmp);

test('T-01-15, AC-01-13, AC-01-10: session có PR → menu "Mở PR" (hook ghi URL https) và "Sao chép tên branch" đúng chuỗi; project đổi lệnh check → ⚠ "cần tin cậy lại", bấm → Projects › Tổng quan', async () => {
  const p = repoWithRemote('aidev menu ', { '.aidev/checks.yaml': checks('git --version'), 'a.ts': 'export const a = 1;\n' });
  const gh = fakeGh(PR_URL);
  const scriptFile = path.join(tmp('aidev menu script '), 'kịch bản.yaml');
  fs.writeFileSync(scriptFile, SCRIPT);
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev menu home '), AIDEV_E2E_FAKE_SCRIPT: scriptFile, AIDEV_E2E_GH: gh.ghPath, GH_CONFIG_DIR: tmp('aidev-gh-config-') });
  const opened = () => app.evaluate(() => (globalThis as unknown as { __aidevE2E: Hooks }).__aidevE2E.shellOpened());
  try {
    const projectId = await prepare(win, p.repo, ['planner', 'implementer']);
    const { session } = await call<{ session: { id: string } }>(win, 'session.create', { workflowId: 'implement', projectId, title: TITLE, request: 'E2E menu: sửa a.ts' });

    // `implement` tới thẻ duyệt → duyệt trên thẻ → push lên remote bare + `gh pr create` giả → `succeeded`, có PR.
    await win.keyboard.press('Control+1');
    await row(win).click();
    const card = win.getByRole('region', { name: 'Cần bạn · Duyệt thay đổi' });
    await expect(card).toBeVisible({ timeout: 120_000 });
    // Chưa có PR: menu chưa có "Mở PR".
    await row(win).click({ button: 'right' });
    const menu = win.getByRole('menu', { name: `Thao tác cho ${TITLE}` });
    await expect(menu.getByRole('menuitem', { name: 'Sao chép tên branch' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: 'Mở PR' })).toHaveCount(0);
    await win.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await card.getByRole('button', { name: /^Duyệt/ }).click();
    await expect.poll(async () => (await detail(win, session.id)).state, { timeout: 120_000 }).toBe('succeeded');
    const d = await detail(win, session.id);
    const branch = d.git?.branch ?? '';
    expect(branch).toMatch(new RegExp(`^aidev/dev-a/${d.seq}-[a-z0-9-]+$`));
    expect(d.git?.prUrl).toBe(PR_URL);

    // AC-01-13: "Mở PR" → main nhận đúng URL `https://` của PR (bản E2E ghi lại, không mở trình duyệt).
    expect(await opened()).toEqual([]);
    await pick(win, 'Mở PR');
    await expect.poll(opened).toEqual([{ kind: 'url', target: PR_URL }]);
    expect(PR_URL).toMatch(/^https:\/\//);
    // AC-01-13: "Sao chép tên branch" → clipboard của máy có đúng tên branch, không báo lỗi.
    await app.evaluate(({ clipboard }) => clipboard.clear());
    await pick(win, 'Sao chép tên branch');
    // `soft`: lỗi ở đây vẫn làm test đỏ nhưng phần AC-01-10 bên dưới vẫn chạy.
    await expect.soft.poll(() => app.evaluate(({ clipboard }) => clipboard.readText()), { timeout: 5_000 }).toBe(branch);
    await expect.soft(win.locator('.shell-sidebar').getByRole('alert')).toHaveCount(0);

    // AC-01-10: đồng đội đổi lệnh check `unit` rồi đẩy lên `main` của remote; dev fetch → project cần tin cậy lại.
    const badge = win.locator('.shell-sidebar').getByRole('button', { name: `Cần tin cậy lại project. Mở ${NAME} ở màn Projects` });
    await expect(badge).toHaveCount(0);
    const mate = path.join(tmp('aidev menu mate '), 'mate');
    git(path.dirname(mate), 'clone', '-q', p.bare, mate);
    fs.writeFileSync(path.join(mate, '.aidev', 'checks.yaml'), checks('git status --short'));
    git(mate, 'commit', '-q', '-am', 'đổi lệnh unit');
    git(mate, 'push', '-q', 'origin', 'main');
    // Fetch qua UI (Projects › Tổng quan): cây chỉ đọc lại `health` khi lệnh `project.*` đi qua UI, không có topic riêng.
    await openProjectTab(win, NAME, 'Tổng quan');
    await win.getByRole('button', { name: 'Fetch lại' }).click();
    await expect(win.getByText('Đã fetch.')).toBeVisible({ timeout: 60_000 });
    await win.keyboard.press('Control+1');
    // Thư mục hiện ⚠; tooltip (title) nêu lý do.
    await expect(badge).toBeVisible({ timeout: 30_000 });
    await expect(badge).toHaveText('⚠');
    await expect(badge).toHaveAttribute('title', 'Cần tin cậy lại project');
    // Bấm ⚠ → màn Projects, project này, tab Tổng quan (có vùng Tin cậy để xử lý).
    await badge.click();
    await expect(win.locator('.shell-iconbar-button[data-screen="projects"]')).toHaveAttribute('aria-current', 'page');
    await expect(win.locator('.pj-tab-content:visible')).toHaveAccessibleName('Tổng quan');
    await expect(win.getByRole('heading', { name: NAME }).first()).toBeVisible();
    await expect(win.getByRole('region', { name: 'Tin cậy' })).toBeVisible({ timeout: 30_000 });
  } finally {
    await app.close();
  }
});
