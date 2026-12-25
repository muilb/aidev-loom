/// <reference lib="dom" />
// T-16-28 trên bản đóng gói E2E, engine thật + git thật + provider giả: hai session `implement` có `approvePlan` dừng ở bước
// `approval` `approve-plan` (thật, không giả lập số qua móc). Badge Cần bạn trên thanh icon tăng 1 mỗi lần trong ≤ 1 s, đo
// từ `createdAt` của approval (engine ghi trong transaction trước khi đẩy topic `approvals`) tới lúc badge đổi trên trang
// (cùng đồng hồ máy); overlay taskbar cùng số qua móc `overlay()` của main (T-16-21); `Ctrl+Shift+N` mở session của
// approval cũ nhất ở màn Sessions và focus vào thẻ (AC-16-04). Chỉ còn session `waiting` → đóng cửa sổ chính thoát app
// không hỏi (R17); mở lại → hai session vẫn `waiting`, hai approval còn nguyên (AC-16-15).
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { call, cleanupTmp, launch, prepare, repoWithRemote, tmp } from './packaged.ts';

const SCRIPT = `schema: aidev/fake-script@1
steps:
  plan:
    - text: "Plan E2E: chỉ cần duyệt"
`;
const TITLE_A = 'E2E duyệt A';
const TITLE_B = 'E2E duyệt B';
/** AC-16-04: badge đổi trong ≤ 1 s sau khi approval được tạo. */
const BADGE_MAX_MS = 1_000;

type Overlay = { count: number; text: string; description: string } | null;
type G = { __aidevE2E: { overlay(): Overlay } };
type Approval = { id: string; sessionId: string; createdAt: number };
type BadgeLog = { text: string; at: number }[];

const overlay = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as G).__aidevE2E.overlay());
const pending = async (win: Page): Promise<Approval[]> => (await call<{ items: Approval[] }>(win, 'approvals.pending', { limit: 100 })).items;
const session = (win: Page, sessionId: string) => call<{ state: string; waitingFor: string | null; currentStepId: string | null }>(win, 'session.get', { sessionId });
const badge = (win: Page) => win.getByTestId('needs-you-badge');

/** Ghi lại mỗi lần chữ của badge đổi kèm `Date.now()` của trang (`''` = không có badge). */
async function watchBadge(win: Page): Promise<void> {
  await win.evaluate(() => {
    const log: BadgeLog = [];
    const read = () => document.querySelector('[data-testid="needs-you-badge"]')?.textContent ?? '';
    let last = read();
    log.push({ text: last, at: Date.now() });
    new MutationObserver(() => {
      const now = read();
      if (now !== last) log.push({ text: (last = now), at: Date.now() });
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
    (window as unknown as { badgeLog: BadgeLog }).badgeLog = log;
  });
}
const badgeAt = async (win: Page, text: string): Promise<number | undefined> =>
  (await win.evaluate(() => (window as unknown as { badgeLog: BadgeLog }).badgeLog)).find((e) => e.text === text)?.at;

/** Tạo session `implement` dừng ở `approve-plan`; chờ approval của nó xuất hiện và trả approval đó. */
async function startWaiting(win: Page, projectId: string, title: string): Promise<Approval> {
  const { session: s } = await call<{ session: { id: string } }>(win, 'session.create', {
    workflowId: 'implement', projectId, title, request: `${title}: chỉ cần duyệt plan`, params: { approvePlan: true },
  });
  await expect.poll(async () => (await session(win, s.id)).state, { timeout: 120_000 }).toBe('waiting');
  expect(await session(win, s.id)).toMatchObject({ waitingFor: 'approval', currentStepId: 'approve-plan' });
  const a = (await pending(win)).find((x) => x.sessionId === s.id);
  expect(a, `approval của ${title}`).toBeDefined();
  return a as Approval;
}

/** Badge hiện `n`, đổi trong ≤ 1 s sau `createdAt`; overlay taskbar cùng số. */
async function expectCount(app: ElectronApplication, win: Page, n: number, createdAt: number): Promise<void> {
  await expect(badge(win)).toHaveText(String(n));
  const at = await badgeAt(win, String(n));
  expect(at, `lúc badge thành ${n}`).toBeDefined();
  expect((at as number) - createdAt, `badge ${n}: ms từ lúc tạo approval`).toBeLessThanOrEqual(BADGE_MAX_MS);
  await expect(win.locator('.shell-iconbar-button[data-screen="needsYou"]')).toHaveAttribute('aria-label', `Cần bạn, ${n} việc đang chờ`);
  // Overlay gộp tối đa 1 lần/giây ở main (OVERLAY_REFRESH_MS).
  await expect.poll(() => overlay(app), { timeout: 2_000 }).toMatchObject({ count: n, text: String(n) });
}

/** `Ctrl+Shift+N` từ màn khác → màn Sessions, session của `title`, focus ở thẻ duyệt plan. */
async function openOldest(win: Page, title: string): Promise<void> {
  await win.keyboard.press('Control+2');
  await expect(win.locator('.shell-iconbar-button[data-screen="workflows"]')).toHaveAttribute('aria-current', 'page');
  await win.keyboard.press('Control+Shift+N');
  await expect(win.locator('.shell-iconbar-button[data-screen="sessions"]')).toHaveAttribute('aria-current', 'page');
  await expect(win.getByRole('heading', { level: 2, name: title })).toBeVisible();
  await expect(win.getByRole('region', { name: 'Cần bạn · Duyệt plan' })).toBeFocused();
}

/** Log JSON của main (`{ event, data }` mỗi dòng), đọc được sau khi app thoát. */
function mainLog(home: string): { event: string; data: Record<string, unknown> }[] {
  const dir = path.join(home, 'logs');
  return fs.readdirSync(dir).filter((f) => f.startsWith('main-'))
    .flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean))
    .map((l) => JSON.parse(l) as { event: string; data: Record<string, unknown> });
}

// Khởi động exe hai lần (~30 s mỗi lần trên máy dev) + hai worktree + hai lượt agent giả.
test.describe.configure({ timeout: 300_000 });
test.afterAll(cleanupTmp);

test('AC-16-04, AC-16-15: approval thật → badge +1 trong ≤ 1 s, overlay cùng số, Ctrl+Shift+N mở thẻ cũ nhất; chỉ còn waiting → đóng cửa sổ thoát không hỏi, mở lại approval còn nguyên', async () => {
  const p = repoWithRemote('aidev badge ', {
    '.aidev/checks.yaml': 'schema: aidev/checks@1\nchecks:\n  unit: { run: "git --version", timeout: 60 }\n',
    'a.ts': 'export const a = 1;\n',
  });
  const scriptFile = path.join(tmp('aidev badge script '), 'kịch bản.yaml');
  fs.writeFileSync(scriptFile, SCRIPT);
  const home = tmp('aidev badge home ');
  const env = { AIDEV_HOME: home, AIDEV_E2E_FAKE_SCRIPT: scriptFile };

  const first = await launch(env);
  let exited = false;
  first.app.process().once('exit', () => (exited = true));
  const before: Approval[] = [];
  try {
    const { app, win } = first;
    const projectId = await prepare(win, p.repo, ['planner', 'implementer']);
    await expect(badge(win)).toHaveCount(0);
    expect(await overlay(app)).toBeNull();
    await watchBadge(win);

    // AC-16-04: mỗi approval mới → badge tăng 1 trong ≤ 1 s, overlay cùng số.
    const a = await startWaiting(win, projectId, TITLE_A);
    await expectCount(app, win, 1, a.createdAt);
    const b = await startWaiting(win, projectId, TITLE_B);
    await expectCount(app, win, 2, b.createdAt);
    before.push(...(await pending(win)));
    expect(before.map((x) => x.id)).toEqual([a.id, b.id]);

    // Ctrl+Shift+N → approval cũ nhất (của A), không phải approval vừa tạo.
    await openOldest(win, TITLE_A);

    // AC-16-15: slot đã nhả (thanh trạng thái 0 chạy · 0 chờ). Hub đẩy cho main trước renderer (main đăng ký trước, gửi
    // đồng bộ), nên trang thấy 0 thì lifecycle của main cũng đã thấy 0.
    await expect(win.getByRole('button', { name: /^▶ 0\/\d+ chạy · 0 chờ$/ })).toBeVisible();
    // Hộp xác nhận (nếu bị gọi nhầm) trả Huỷ: app sẽ không thoát và log có `lifecycle:confirm`.
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = (async () => ({ response: 2, checkboxChecked: false })) as typeof dialog.showMessageBox;
    });
    await app.evaluate(({ BrowserWindow }) => void BrowserWindow.getAllWindows()[0]?.close());
    await expect.poll(() => exited, { timeout: 30_000 }).toBe(true);
  } finally {
    if (!exited) await first.app.close();
  }
  const log = mainLog(home);
  expect(log.filter((e) => e.event === 'lifecycle:confirm')).toEqual([]);
  expect(log.filter((e) => e.event === 'lifecycle:tray')).toEqual([]);
  expect(log.filter((e) => e.event === 'lifecycle:quit').map((e) => e.data['reason'])).toEqual(['window_closed_idle']);

  // Mở lại: hai session vẫn `waiting` ở `approve-plan`, hai approval còn nguyên (cùng id, chưa quyết), badge 2 ngay.
  const { app, win } = await launch(env);
  try {
    const [a, b] = before as [Approval, Approval];
    expect(await pending(win)).toEqual(before);
    for (const x of [a, b]) {
      expect(await session(win, x.sessionId)).toMatchObject({ state: 'waiting', waitingFor: 'approval', currentStepId: 'approve-plan' });
      expect(await call<{ state: string; decision: unknown }>(win, 'approval.get', { approvalId: x.id })).toMatchObject({ state: 'pending', decision: null });
    }
    await expect(badge(win)).toHaveText('2');
    await expect.poll(() => overlay(app), { timeout: 2_000 }).toMatchObject({ count: 2, text: '2' });
    await openOldest(win, TITLE_A);
  } finally {
    await app.close();
  }
});
