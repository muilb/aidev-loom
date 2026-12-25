/// <reference lib="dom" />
// T-16-40 trên bản đóng gói E2E: cửa sổ theo project (F16 §4.9), phần của main — mở, đóng, khay, mở lại, gỡ project, báo
// thay đổi. Nội dung trong cửa sổ project (cây chỉ có project đó, vị trí riêng) là T-16-41, kiểm ở T-16-42.
import path from 'node:path';
import { type ElectronApplication, type Page, expect, test } from '@playwright/test';
import { call, cleanupTmp, launch, repoWithRemote, tmp } from './packaged.ts';

type Hooks = {
  simulateSlots(running: number, queued: number): number;
  slotsPushes(): number;
  trayVisible(): boolean;
  trayClick(): void;
  hubStats(): { engineTopics: number };
};
type G = { __aidevE2E: Hooks };
type W = { aidev: { window: { openProject(id: string): void; focusMain(t?: unknown): void; onChanged(cb: (k: string) => void): () => void } }; __changed?: string[] };

test.describe.configure({ timeout: 180_000 });
test.afterAll(cleanupTmp);

/** Tiêu đề các cửa sổ đang hiện, theo thứ tự chữ cái. */
const shown = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).map((w) => w.getTitle()).sort());
const close = (app: ElectronApplication, title: string) =>
  app.evaluate(({ BrowserWindow }, t) => void BrowserWindow.getAllWindows().find((w) => w.getTitle() === t)?.close(), title);
const tray = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as G).__aidevE2E.trayVisible());
const slots = async (app: ElectronApplication, running: number) => {
  await expect.poll(() => app.evaluate(() => (globalThis as unknown as G).__aidevE2E.slotsPushes())).toBeGreaterThan(0);
  await app.evaluate((_e, n) => (globalThis as unknown as G).__aidevE2E.simulateSlots(n, 0), running);
};

async function register(win: Page, name: string): Promise<{ id: string; title: string }> {
  const { repo } = repoWithRemote(`aidev e2e cua so ${name} `, { 'README.md': `# ${name}\n` });
  await call(win, 'project.register', { path: repo });
  const { items } = await call<{ items: { project: { id: string; name: string; path: string } }[] }>(win, 'projects.list', {});
  const project = items.map((i) => i.project).find((p) => path.resolve(p.path).toLowerCase() === path.resolve(repo).toLowerCase());
  if (!project) throw new Error('không thấy project vừa thêm');
  return { id: project.id, title: `${project.name} — aidev` };
}
const openProject = (win: Page, id: string) => win.evaluate((p) => (window as unknown as W).aidev.window.openProject(p), id);

test('AC-16-19, AC-16-22, AC-16-23: mở một lần mỗi project; báo cửa sổ khác; đóng từng cửa sổ, cửa sổ cuối mới xuống khay', async () => {
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev e2e cua so ') });
  try {
    await expect.poll(() => shown(app), { timeout: 60_000 }).toEqual(['aidev']);
    const a = await register(win, 'mot');
    const topics = () => app.evaluate(() => (globalThis as unknown as G).__aidevE2E.hubStats().engineTopics);
    const before = await topics();
    const [second] = await Promise.all([app.waitForEvent('window'), openProject(win, a.id)]);
    await expect.poll(() => shown(app)).toEqual(['aidev', a.title].sort());
    expect(second.url()).toContain(`window=project&projectId=${a.id}`);
    await openProject(win, a.id);
    // Đổi cài đặt ở cửa sổ chính → cửa sổ kia được báo; cửa sổ gửi thì không.
    for (const p of [win, second]) {
      await p.evaluate(() => {
        const w = window as unknown as W;
        w.__changed = [];
        w.aidev.window.onChanged((k) => w.__changed?.push(k));
      });
    }
    await call(win, 'settings.update', { general: { theme: 'dark' } });
    await expect.poll(() => second.evaluate(() => (window as unknown as W).__changed), { timeout: 1_000 }).toEqual(['settings']);
    expect(await win.evaluate(() => (window as unknown as W).__changed)).toEqual([]);
    expect(await shown(app)).toHaveLength(2);
    // Hai cửa sổ cùng nghe các topic như nhau → engine vẫn một lượt mỗi topic (NFR-03).
    expect(await topics()).toBe(before);

    await slots(app, 1);
    await close(app, 'aidev');
    await expect.poll(() => shown(app)).toEqual([a.title]);
    expect(await tray(app)).toBe(false);
    await close(app, a.title);
    await expect.poll(() => tray(app)).toBe(true);
    expect(await shown(app)).toEqual([]);
    await app.evaluate(() => (globalThis as unknown as G).__aidevE2E.trayClick());
    await expect.poll(() => shown(app)).toEqual([a.title]);
    expect(await tray(app)).toBe(false);
    // Settings chỉ ở cửa sổ chính (AC-16-25, phần main).
    await second.evaluate(() => (window as unknown as W).aidev.window.focusMain({ screen: 'settings' }));
    await expect.poll(() => shown(app)).toEqual(['aidev', a.title].sort());
  } finally {
    await slots(app, 0);
    await app.close();
  }
});

test('AC-16-20, AC-16-24: mở lại đúng cửa sổ đang mở lúc thoát; gỡ project khi cửa sổ chính đang ẩn → cửa sổ chính hiện', async () => {
  const home = tmp('aidev e2e cua so lai ');
  let a: { id: string; title: string };
  let b: { id: string; title: string };
  const first = await launch({ AIDEV_HOME: home });
  try {
    await expect.poll(() => shown(first.app), { timeout: 60_000 }).toEqual(['aidev']);
    a = await register(first.win, 'mot');
    b = await register(first.win, 'hai');
    await openProject(first.win, a.id);
    await openProject(first.win, b.id);
    await expect.poll(() => shown(first.app)).toEqual(['aidev', a.title, b.title].sort());
    await close(first.app, b.title);
    await expect.poll(() => shown(first.app)).toEqual(['aidev', a.title].sort());
  } finally {
    await first.app.close();
  }
  const { app } = await launch({ AIDEV_HOME: home });
  try {
    await expect.poll(() => shown(app), { timeout: 60_000 }).toEqual(['aidev', a.title].sort());
    await close(app, 'aidev');
    await expect.poll(() => shown(app)).toEqual([a.title]);
    const own = app.windows().find((p) => p.url().includes('window=project'));
    if (!own) throw new Error('thiếu cửa sổ project');
    await own.evaluate((id) => void (window as unknown as { aidev: { call(n: string, i: unknown): Promise<unknown> } }).aidev.call('project.remove', { projectId: id }), a.id);
    await expect.poll(() => shown(app)).toEqual(['aidev']);
    expect(app.windows()).toHaveLength(1);
  } finally {
    await app.close();
  }
});
