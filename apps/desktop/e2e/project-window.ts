/// <reference lib="dom" />
// Phần dùng chung của ba bài project-window*.e2e.ts (F16 §4.9): thêm project, mở / đóng cửa sổ theo tiêu đề, xem cửa sổ nào đang hiện.
import path from 'node:path';
import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { call, repoWithRemote } from './packaged.ts';

/** Tiêu đề cửa sổ chính. */
export const MAIN = 'aidev';

/** Tiêu đề các cửa sổ đang hiện, theo thứ tự chữ cái. */
export const shown = (app: ElectronApplication): Promise<string[]> =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((w) => w.isVisible()).map((w) => w.getTitle()).sort());

/** Đóng cửa sổ như khi bấm nút X. */
export const close = (app: ElectronApplication, title: string): Promise<void> =>
  app.evaluate(({ BrowserWindow }, t) => void BrowserWindow.getAllWindows().find((w) => w.getTitle() === t)?.close(), title);

/** Icon màn `screen` ở thanh icon. */
export const icon = (p: Page, screen: string): Locator => p.locator(`.shell-iconbar-button[data-screen="${screen}"]`);

/** Mở cửa sổ của project qua bridge, từ bất kỳ cửa sổ nào. */
export const openProject = (p: Page, id: string): Promise<void> =>
  p.evaluate((x) => (window as unknown as { aidev: { window: { openProject(id: string): void } } }).aidev.window.openProject(x), id);

/** Cửa sổ của project đang có, kể cả đang ẩn. */
export const projectPage = (app: ElectronApplication, id: string): Page | undefined => app.windows().find((p) => p.url().includes(`projectId=${id}`));

export interface Registered {
  id: string;
  /** Tiêu đề cửa sổ riêng của project. */
  title: string;
}

/** Repo mới có remote, thêm vào app với tên `name`. */
export async function register(win: Page, name: string): Promise<Registered> {
  const { repo } = repoWithRemote(`aidev e2e cua so ${name} `, { 'README.md': `# ${name}\n` });
  await call(win, 'project.register', { path: repo, name });
  const { items } = await call<{ items: { project: { id: string; name: string; path: string } }[] }>(win, 'projects.list', {});
  const project = items.map((i) => i.project).find((p) => path.resolve(p.path).toLowerCase() === path.resolve(repo).toLowerCase());
  if (!project) throw new Error('không thấy project vừa thêm');
  return { id: project.id, title: `${project.name} — aidev` };
}
