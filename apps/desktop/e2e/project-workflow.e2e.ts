/// <reference lib="dom" />
// T-05-13 trên bản đóng gói E2E, engine thật + git thật + provider giả: workflow khai trong `.aidev/workflows/` của repo. Hộp thoại
// Session mới thấy nó, nút Bắt đầu tắt tới khi người dùng xem và tin cậy (F12 R2d, INV-21), rồi session chạy đúng bản đó tới hết
// bước đầu (F05 AC-05-16, AC-05-17). Vai trò `assistant` đổi sang `fake/small` như m2-chat.e2e.ts để không gọi claude.exe.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXE = process.env['AIDEV_E2E_EXE'] ?? path.join(ROOT, 'release', 'e2e', 'win-unpacked', 'aidev.exe');

const TITLE = 'E2E xem repo';
const WORKFLOW = `schema: aidev/workflow@1
id: e2e-xem-repo
title: ${TITLE}
input: { request: optional }
params:
  muc: { type: string, default: "tổng quan", label: "Mức chi tiết" }
workspace: worktree
budget: { minutes: 7 }
steps:
  - id: xem
    uses: agent
    timeout: 6
    with: { role: assistant, profile: read-only, prompt_file: prompts/xem.md }
`;
const PROMPT = 'Đọc README rồi tóm tắt repo E2E.\n';

type Hooks = { engineReady(): Promise<unknown> };
type Bridge = { aidev: { call(name: string, input: unknown): Promise<unknown> } };
const call = <T>(win: Page, name: string, input: unknown): Promise<T> =>
  win.evaluate(([n, i]) => (window as unknown as Bridge).aidev.call(n as string, i), [name, input] as const) as Promise<T>;

/** Repo git tạm không có remote (đường dẫn có khoảng trắng), workflow và prompt đã commit. */
function makeRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev wf repo '));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'aidev e2e');
  git('config', 'user.email', 'e2e@example.test');
  fs.mkdirSync(path.join(dir, '.aidev', 'workflows', 'prompts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'README.md'), '# wf\n');
  fs.writeFileSync(path.join(dir, '.aidev', 'workflows', 'xem.yaml'), WORKFLOW);
  fs.writeFileSync(path.join(dir, '.aidev', 'workflows', 'prompts', 'xem.md'), PROMPT);
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8' }).trim().replaceAll('/', path.sep);
}

async function launch(home: string): Promise<{ app: ElectronApplication; win: Page }> {
  expect(fs.existsSync(EXE), `thiếu ${EXE} — chạy pack:dir:e2e trước`).toBe(true);
  const app = await electron.launch({
    executablePath: EXE,
    env: { ...process.env, AIDEV_HOME: home, AIDEV_AUDIT_KEY_HEX: randomBytes(32).toString('hex') },
  });
  const win = await app.firstWindow();
  await app.evaluate(() => (globalThis as unknown as { __aidevE2E: Hooks }).__aidevE2E.engineReady());
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1280, 800));
  await expect(win.locator('.shell')).toHaveAttribute('data-layout', 'wide');
  return { app, win };
}

/** Tiếng Việt, `assistant` → provider giả, project đã thêm và tin cậy lệnh; mở lại trang để UI đọc cài đặt mới. */
async function prepare(win: Page, repo: string): Promise<string> {
  await call(win, 'settings.update', { general: { language: 'vi' }, agents: { roles: { assistant: { chain: [{ provider: 'fake', model: 'small' }] } } } });
  const { project } = await call<{ project: { id: string } }>(win, 'project.register', { path: repo });
  const info = await call<{ configSha: string; commandsHash: string }>(win, 'project.trustInfo', { projectId: project.id });
  await call(win, 'project.trust', { projectId: project.id, configSha: info.configSha, commandsHash: info.commandsHash });
  await win.reload();
  await expect(win.locator('html')).toHaveAttribute('lang', 'vi');
  return project.id;
}

// Khởi động exe dưới Playwright mất tới ~30 s trên máy dev.
test.describe.configure({ timeout: 180_000 });

test('AC-05-17, AC-05-16: workflow của project chưa tin cậy → xem và tin cậy ngay trong hộp thoại → session chạy đúng bản đó, xong bước đầu', async () => {
  const repo = makeRepo();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev wf home '));
  const { app, win } = await launch(home);
  try {
    const projectId = await prepare(win, repo);
    await win.keyboard.press('Control+N');
    const dlg = win.getByRole('dialog', { name: 'Session mới' });
    await dlg.getByRole('combobox', { name: 'Project' }).selectOption(projectId);
    await dlg.getByRole('radio', { name: new RegExp(TITLE) }).check();
    const start = dlg.getByRole('button', { name: 'Bắt đầu' });
    await expect(start).toHaveAttribute('aria-disabled', 'true');
    await dlg.getByRole('button', { name: 'Xem và tin cậy workflow' }).click();

    // Màn tin cậy hiện phần sẽ chạy: cấu hình chung, tham số, bước, toàn văn prompt.
    const trust = win.getByRole('dialog', { name: 'Tin cậy workflow' });
    await expect(trust.getByRole('region', { name: 'Cấu hình chung' })).toContainText('7 phút');
    await expect(trust.getByRole('region', { name: 'Tham số' })).toContainText('tổng quan');
    await expect(trust.getByRole('region', { name: 'Các bước' })).toContainText('Thời gian chờ tối đa: 6 phút');
    await expect(trust.getByRole('region', { name: 'File prompt' })).toContainText(PROMPT.trim());
    // Id này không trùng bản built-in nào của app.
    await expect(trust.getByText(/trùng id/)).toHaveCount(0);
    const button = trust.getByRole('button', { name: 'Tin cậy workflow này' });
    await expect(button).toBeDisabled();
    await trust.getByRole('checkbox', { name: /Tôi đã đọc hết/ }).check();
    await button.click();

    await expect(start).toHaveAttribute('aria-disabled', 'false');
    await start.click();
    await expect(dlg).toBeHidden();

    const strip = win.getByRole('navigation', { name: 'Dải bước' });
    await expect(strip).toContainText('xem', { timeout: 60_000 });
    await expect(win.getByRole('log').getByText(/fake: /).first()).toBeVisible({ timeout: 60_000 });
    const { projects } = await call<{ projects: { roots: { id: string }[] }[] }>(win, 'session.tree', { projectId });
    const ids = projects.flatMap((p) => p.roots.map((r) => r.id));
    expect(ids).toHaveLength(1);
    const sessionId = ids[0];
    await expect.poll(async () => (await call<{ items: { stepId: string; state: string }[] }>(win, 'session.steps', { sessionId })).items.map((s) => [s.stepId, s.state])).toEqual([['xem', 'passed']]);
    expect((await call<{ workflow: { id: string; source: string } }>(win, 'session.get', { sessionId })).workflow).toMatchObject({ id: 'e2e-xem-repo', source: 'project' });
  } finally {
    await app.close();
    for (const dir of [repo, home]) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
