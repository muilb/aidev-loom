/// <reference lib="dom" />
// T-16-42 trên bản đóng gói E2E, engine thật + git thật + provider giả: bấm thông báo OS của một approval thật → đúng cửa sổ
// lên trước, mở đúng session và thẻ (AC-16-21, F16 R26). Bản E2E ghi lại thông báo thay vì gửi cho Windows; bấm qua móc
// `clickNotice`, đi đúng đường `onClick` của thông báo thật. Kèm các ý project-window*.e2e.ts chưa kiểm: hai session khác
// nhau ở hai cửa sổ còn đúng sau khi mở lại (AC-16-20), Settings khi cửa sổ chính đang ẩn (AC-16-25), đóng cửa sổ cuối khi
// không có session chạy → thoát, không khay (AC-16-22), mở lại project đã có cửa sổ → cửa sổ đó lên trước (AC-16-19).
import fs from 'node:fs';
import path from 'node:path';
import { type ElectronApplication, type Page, expect, test } from '@playwright/test';
import { call, cleanupTmp, launch, prepare, repoWithRemote, tmp } from './packaged.ts';

const SCRIPT = `schema: aidev/fake-script@1
steps:
  plan:
    - text: "Plan E2E: chỉ cần duyệt"
`;
const FILES = {
  '.aidev/checks.yaml': 'schema: aidev/checks@1\nchecks:\n  unit: { run: "git --version", timeout: 60 }\n',
  'a.ts': 'export const a = 1;\n',
};
const MAIN = 'aidev';
const SHOP = 'web-shop — aidev';
const TITLE_SHOP = 'E2E duyệt web-shop';
const TITLE_API = 'E2E duyệt api-server';

type Hooks = { notices(): { approvalId: string }[]; clickNotice(id: string): boolean };
type G = { __aidevE2E: Hooks; __raised: string[]; __watched?: Set<number> };
type W = { aidev: { window: { openProject(id: string): void } } };

test.describe.configure({ timeout: 300_000 });
test.afterAll(cleanupTmp);

const shown = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).map((w) => w.getTitle()).sort());
const close = (app: ElectronApplication, title: string) =>
  app.evaluate(({ BrowserWindow }, t) => void BrowserWindow.getAllWindows().find((w) => w.getTitle() === t)?.close(), title);
const icon = (p: Page, screen: string) => p.locator(`.shell-iconbar-button[data-screen="${screen}"]`);
const card = (p: Page) => p.getByRole('region', { name: 'Cần bạn · Duyệt plan' });

/**
 * Từ lúc gọi, ghi tiêu đề cửa sổ mỗi lần main gọi `focus()` để đưa nó lên trước. Không hỏi `isFocused()`: Windows có thể không cho app
 * chạy nền giành tiêu điểm (máy CI, máy đang có người dùng), nên kết quả không phụ thuộc app.
 */
const watchRaise = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => {
    const g = globalThis as unknown as G;
    g.__raised = [];
    g.__watched ??= new Set();
    for (const w of BrowserWindow.getAllWindows()) {
      if (g.__watched.has(w.id)) continue;
      g.__watched.add(w.id);
      const focus = w.focus.bind(w);
      w.focus = () => (g.__raised.push(w.getTitle()), focus());
    }
  });
const raised = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as G).__raised.splice(0));

/** Thông báo của approval đã được main ghi nhận rồi bấm nó. */
async function clickNotice(app: ElectronApplication, approvalId: string): Promise<void> {
  await expect
    .poll(() => app.evaluate(() => (globalThis as unknown as G).__aidevE2E.notices().map((n) => n.approvalId)))
    .toContain(approvalId);
  expect(await app.evaluate((_e, id) => (globalThis as unknown as G).__aidevE2E.clickNotice(id), approvalId)).toBe(true);
}

/** Cửa sổ đang ở màn Sessions, session `title`, focus ở thẻ duyệt plan. */
async function expectCard(p: Page, title: string): Promise<void> {
  await expect(icon(p, 'sessions')).toHaveAttribute('aria-current', 'page');
  await expect(p.getByRole('heading', { level: 2, name: title })).toBeVisible();
  await expect(card(p)).toBeFocused();
}

/** Session `implement` dừng ở bước duyệt plan. */
async function startWaiting(win: Page, projectId: string, title: string): Promise<{ sessionId: string; approvalId: string }> {
  const { session } = await call<{ session: { id: string } }>(win, 'session.create', {
    workflowId: 'implement', projectId, title, request: `${title}: chỉ cần duyệt plan`, params: { approvePlan: true },
  });
  const pending = async () =>
    (await call<{ items: { id: string; sessionId: string }[] }>(win, 'approvals.pending', { limit: 100 })).items.find((a) => a.sessionId === session.id)?.id;
  await expect.poll(pending, { timeout: 120_000 }).toBeDefined();
  return { sessionId: session.id, approvalId: (await pending()) as string };
}

test('AC-16-21, AC-16-20, AC-16-19, AC-16-25, AC-16-22: bấm thông báo → đúng cửa sổ và thẻ; mở lại đúng hai session; đóng cửa sổ cuối khi rảnh → thoát', async () => {
  const script = path.join(tmp('aidev thong bao script '), 'kịch bản.yaml');
  fs.writeFileSync(script, SCRIPT);
  const env = { AIDEV_HOME: tmp('aidev thong bao home '), AIDEV_E2E_FAKE_SCRIPT: script };
  let shopId: string;
  let x: { sessionId: string; approvalId: string };
  let y: { sessionId: string; approvalId: string };

  const first = await launch(env);
  try {
    const { app, win } = first;
    // `prepare` thêm project theo tên thư mục; đổi tên để phân biệt hai cửa sổ.
    shopId = await prepare(win, repoWithRemote('aidev thong bao shop ', FILES).repo, ['planner', 'implementer']);
    await call(win, 'project.update', { projectId: shopId, name: 'web-shop' });
    const apiId = await prepare(win, repoWithRemote('aidev thong bao api ', FILES).repo, ['planner', 'implementer']);
    await call(win, 'project.update', { projectId: apiId, name: 'api-server' });
    x = await startWaiting(win, shopId, TITLE_SHOP);
    y = await startWaiting(win, apiId, TITLE_API);

    // `web-shop` chưa có cửa sổ riêng → cửa sổ chính.
    await icon(win, 'workflows').click();
    await watchRaise(app);
    await clickNotice(app, x.approvalId);
    await expectCard(win, TITLE_SHOP);
    expect(await raised(app)).toEqual([MAIN]);
    expect(await shown(app)).toEqual([MAIN]);

    // Có cửa sổ riêng (đang thu nhỏ) → cửa sổ đó lên trước, đúng thẻ; cửa sổ chính giữ nguyên màn.
    await icon(win, 'workflows').click();
    const openShop = () => win.evaluate((id) => (window as unknown as W).aidev.window.openProject(id), shopId);
    const [shop] = await Promise.all([app.waitForEvent('window'), openShop()]);
    await expect.poll(() => shown(app)).toEqual([MAIN, SHOP].sort());
    await expect(icon(shop, 'sessions')).toBeVisible();
    await watchRaise(app);
    const shopWin = await app.browserWindow(shop);
    await shopWin.evaluate((w) => w.minimize());
    await expect.poll(() => shopWin.evaluate((w) => w.isMinimized())).toBe(true);
    await clickNotice(app, x.approvalId);
    await expectCard(shop, TITLE_SHOP);
    expect(await raised(app)).toEqual([SHOP]);
    expect(await shopWin.evaluate((w) => w.isMinimized())).toBe(false);
    await expect(icon(win, 'workflows')).toHaveAttribute('aria-current', 'page');

    // AC-16-19: mở lại project đã có cửa sổ → cửa sổ đó lên trước, không có cửa sổ thứ hai.
    await openShop();
    await expect.poll(() => raised(app)).toEqual([SHOP]);
    expect(app.windows()).toHaveLength(2);

    // Project không có cửa sổ riêng, cửa sổ chính đang ẩn → cửa sổ chính hiện, đúng thẻ; cửa sổ `web-shop` không đổi.
    await close(app, MAIN);
    await expect.poll(() => shown(app)).toEqual([SHOP]);
    await clickNotice(app, y.approvalId);
    await expect.poll(() => shown(app)).toEqual([MAIN, SHOP].sort());
    await expectCard(win, TITLE_API);
    expect(await raised(app)).toEqual([MAIN]);
    await expect(shop.getByRole('heading', { level: 2, name: TITLE_SHOP })).toBeVisible();

    // AC-16-20: đợi lưu vị trí của từng cửa sổ rồi thoát khi cả hai đang mở.
    await expect
      .poll(async () => (await call<{ ui: unknown }>(win, 'settings.get', {})).ui)
      .toMatchObject({ sessions: { openSessionId: y.sessionId }, projectWindows: { [shopId]: { open: true, sessions: { openSessionId: x.sessionId } } } });
  } finally {
    await first.app.close();
  }

  const { app, win } = await launch(env);
  let exited = false;
  app.process().once('exit', () => (exited = true));
  try {
    await expect.poll(() => shown(app), { timeout: 60_000 }).toEqual([MAIN, SHOP].sort());
    const shop = app.windows().find((p) => p.url().includes(`projectId=${shopId}`));
    if (!shop) throw new Error('thiếu cửa sổ project');
    await expect(shop.getByRole('heading', { level: 2, name: TITLE_SHOP })).toBeVisible();
    await expect(win.getByRole('heading', { level: 2, name: TITLE_API })).toBeVisible();

    // AC-16-25: bấm icon Settings ở cửa sổ project khi cửa sổ chính đang ẩn.
    await close(app, MAIN);
    await expect.poll(() => shown(app)).toEqual([SHOP]);
    await icon(shop, 'settings').click();
    await expect.poll(() => shown(app)).toEqual([MAIN, SHOP].sort());
    await expect(icon(win, 'settings')).toHaveAttribute('aria-current', 'page');
    await expect(icon(shop, 'sessions')).toHaveAttribute('aria-current', 'page');

    // AC-16-22: chỉ còn session `waiting` → đóng cửa sổ project không thoát, đóng cửa sổ cuối thì thoát.
    await close(app, SHOP);
    await expect.poll(() => shown(app)).toEqual([MAIN]);
    expect(exited).toBe(false);
    await close(app, MAIN);
    await expect.poll(() => exited, { timeout: 30_000 }).toBe(true);
  } finally {
    if (!exited) await app.close();
  }
  // Không xuống khay, không hỏi; mỗi lần chạy app chỉ mở một engine (AC-16-19).
  const dir = path.join(env.AIDEV_HOME, 'logs');
  const events = fs.readdirSync(dir).filter((f) => f.startsWith('main-'))
    .flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean))
    .map((l) => (JSON.parse(l) as { event: string }).event);
  expect(events.filter((e) => e === 'lifecycle:tray' || e === 'lifecycle:confirm')).toEqual([]);
  expect(events.filter((e) => e === 'engine:spawn')).toHaveLength(2);
});
