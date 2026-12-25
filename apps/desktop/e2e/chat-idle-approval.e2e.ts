/// <reference lib="dom" />
// T-04-27, AC-04-06 trên bản đóng gói E2E, engine thật + git thật + provider giả (kịch bản mặc định "fake: <tin nhắn>"):
// 3 chat đã trả lời xong, chờ lượt sau (`waiting(input)`) + 1 session `implement` dừng ở bước `approval` `approve-plan`.
// Chat rảnh không phải việc "Cần bạn" (F04 R2b): badge trên thanh icon = 1, overlay taskbar = 1, thông báo OS đúng 1 cái
// (của approval), 3 chat hiện `○` ở danh sách Chats. Dùng lại badge (`needs-you-badge`), móc `overlay()` (T-16-21) và
// móc `notices()` (T-16-33) như approval-badge.e2e.ts (#609); file này không thêm móc nào.
import { expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { call, cleanupTmp, launch, prepare, repoWithRemote, tmp } from './packaged.ts';

const CHATS = ['Hỏi A về repo', 'Hỏi B về repo', 'Hỏi C về repo'];
const TITLE = 'E2E duyệt plan';

type Notice = { approvalId: string; sessionId: string; kind: string };
type G = { __aidevE2E: { overlay(): { count: number; text: string } | null; notices(): Notice[] } };
type Approval = { id: string; sessionId: string };
type Detail = { state: string; waitingFor: string | null; currentStepId: string | null };

const overlay = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as G).__aidevE2E.overlay());
const notices = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as G).__aidevE2E.notices());
const pending = async (win: Page): Promise<Approval[]> => (await call<{ items: Approval[] }>(win, 'approvals.pending', { limit: 100 })).items;
const detail = (win: Page, sessionId: string) => call<Detail>(win, 'session.get', { sessionId });
const badge = (win: Page) => win.getByTestId('needs-you-badge');
const create = async (win: Page, input: Record<string, unknown>): Promise<string> => (await call<{ session: { id: string } }>(win, 'session.create', input)).session.id;

// Khởi động exe dưới Playwright mất tới ~30 s trên máy dev; 3 lượt chat giả + một worktree.
test.describe.configure({ timeout: 240_000 });
test.afterAll(cleanupTmp);

test('T-04-27, AC-04-06: 3 chat chờ lượt sau + 1 approval → badge Cần bạn = 1, overlay taskbar = 1, 3 chat ○ ở danh sách Chats, đúng 1 thông báo OS (của approval)', async () => {
  const p = repoWithRemote('aidev chat idle ', {
    '.aidev/checks.yaml': 'schema: aidev/checks@1\nchecks:\n  unit: { run: "git --version", timeout: 60 }\n',
    'a.ts': 'export const a = 1;\n',
  });
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev chat idle home ') });
  try {
    const projectId = await prepare(win, p.repo, ['assistant', 'planner', 'implementer']);

    // 3 chat: mỗi chat một lượt, provider giả trả lời xong → `waiting(input)` = rảnh.
    const chatIds: string[] = [];
    for (const message of CHATS) chatIds.push(await create(win, { workflowId: 'chat', projectId, request: message }));
    for (const id of chatIds) {
      await expect.poll(async () => (await detail(win, id)).waitingFor, { timeout: 60_000 }).toBe('input');
      expect((await detail(win, id)).state).toBe('waiting');
    }
    // Chỉ có chat rảnh: không badge, không overlay, không thông báo OS nào, không việc Cần bạn nào.
    await expect(badge(win)).toHaveCount(0);
    expect(await overlay(app)).toBeNull();
    expect(await notices(app)).toEqual([]);
    expect(await pending(win)).toEqual([]);

    // Thêm 1 approval thật: `implement` với `approvePlan` dừng ở `approve-plan`.
    const sessionId = await create(win, { workflowId: 'implement', projectId, title: TITLE, request: `${TITLE}: chỉ cần duyệt plan`, params: { approvePlan: true } });
    await expect.poll(async () => (await detail(win, sessionId)).waitingFor, { timeout: 120_000 }).toBe('approval');
    const approvals = await pending(win);
    expect(approvals.map((a) => a.sessionId)).toEqual([sessionId]);

    // Badge = 1 (không phải 4), tên đọc kèm số; overlay taskbar cùng số (gộp tối đa 1 lần/giây ở main).
    await expect(badge(win)).toHaveText('1');
    await expect(win.locator('.shell-iconbar-button[data-screen="needsYou"]')).toHaveAttribute('aria-label', 'Cần bạn, 1 việc đang chờ');
    await expect.poll(() => overlay(app), { timeout: 2_000 }).toMatchObject({ count: 1, text: '1' });
    // Đúng 1 thông báo OS, của approval; không thông báo nào của chat.
    await expect.poll(async () => (await notices(app)).length).toBe(1);
    expect(await notices(app)).toMatchObject([{ approvalId: approvals[0]?.id, sessionId, kind: 'plan' }]);

    // Danh sách Chats: 3 chat, mỗi chat ký hiệu `○` và tên trạng thái "rảnh"; chat không nằm trong lọc "Cần tôi" của cây.
    await win.keyboard.press('Control+1');
    await win.locator('.shell-sidebar').getByRole('treeitem', { name: /^Chats\s*3$/ }).click();
    const rows = win.getByRole('list', { name: 'Chats' }).getByRole('listitem');
    await expect(rows).toHaveCount(3);
    for (const message of CHATS) {
      const row = rows.filter({ hasText: message });
      await expect(row.getByRole('button', { name: new RegExp(`^rảnh: ${message}`) })).toBeVisible();
      await expect(row).toContainText('○');
    }
    const needsMe = await call<{ projects: { roots: { id: string }[] }[] }>(win, 'session.tree', { filter: 'needs_me' });
    expect(needsMe.projects.flatMap((x) => x.roots.map((r) => r.id))).toEqual([sessionId]);

    // Số không đổi sau khi mọi thứ đã yên: vẫn 1 badge, 1 overlay, 1 thông báo.
    await expect(badge(win)).toHaveText('1');
    expect(await overlay(app)).toMatchObject({ count: 1 });
    expect(await notices(app)).toHaveLength(1);
  } finally {
    await app.close();
  }
});
