/// <reference lib="dom" />
// Phần dùng chung của E2E trên bản đóng gói có engine thật + git thật (T-06-41, T-12-42): khởi động exe, gọi Engine API qua
// bridge của trang, thư mục tạm, git có danh tính riêng, repo clone từ remote bare cục bộ (plan F10 Q8, không mạng).
// File này không khớp `*.e2e.ts` nên Playwright không chạy nó như test.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const EXE = process.env['AIDEV_E2E_EXE'] ?? path.join(ROOT, 'release', 'e2e', 'win-unpacked', 'aidev.exe');

export type Hooks = { engineReady(): Promise<unknown>; shellOpened(): { kind: string; target: string }[] };
type Bridge = { aidev: { call(name: string, input: unknown): Promise<unknown> } };

/** Gọi Engine API từ trang (cùng đường với UI). Lỗi API → promise bị từ chối với `{error: {code, reason}}`. */
export const call = <T>(win: Page, name: string, input: unknown): Promise<T> =>
  win.evaluate(([n, i]) => (window as unknown as Bridge).aidev.call(n as string, i), [name, input] as const) as Promise<T>;

/** Mã lỗi API của một lần gọi (`ok` nếu thành công). */
export const callError = (win: Page, name: string, input: unknown): Promise<{ code: string; reason?: string } | 'ok'> =>
  win.evaluate(
    ([n, i]) =>
      (window as unknown as Bridge).aidev.call(n as string, i).then(
        () => 'ok' as const,
        (e: unknown) => {
          const err = (e as { error?: { code?: string; reason?: string } }).error ?? {};
          return { code: err.code ?? 'unknown', ...(err.reason ? { reason: err.reason } : {}) };
        },
      ),
    [name, input] as const,
  );

/** Thư mục tạm; `cleanupTmp()` (trong `afterAll`) xoá hết. */
const dirs: string[] = [];
export const tmp = (prefix: string): string => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(d);
  return d;
};
export function cleanupTmp(): void {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

/** git có danh tính riêng (máy CI không có `user.name` toàn cục), không ký commit. */
export const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=aidev e2e', '-c', 'user.email=e2e@example.test', ...args], {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

/**
 * Repo `repo e2e` (đường dẫn có khoảng trắng) với các file `files` đã commit lên `main` và đẩy lên remote bare cục bộ
 * `remote.git`. Trả thư mục gốc repo đúng như git báo (tránh lệch 8.3 / hoa thường so với `project.register`).
 */
export function repoWithRemote(prefix: string, files: Record<string, string>): { root: string; repo: string; bare: string } {
  const root = tmp(prefix);
  const dir = path.join(root, 'repo e2e');
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'aidev e2e');
  git(dir, 'config', 'user.email', 'e2e@example.test');
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  const bare = path.join(root, 'remote.git');
  git(root, 'init', '-q', '--bare', '-b', 'main', bare);
  git(dir, 'remote', 'add', 'origin', bare);
  git(dir, 'push', '-q', '-u', 'origin', 'main');
  return { root, repo: git(dir, 'rev-parse', '--show-toplevel').replaceAll('/', path.sep), bare };
}

/** `gh` giả: login `dev-a`, chưa có nhãn / PR, `pr create` in link PR; mọi lần gọi ghi một dòng JSON vào `log`. */
const FAKE_GH = `import fs from 'node:fs';
const [cfgPath, ...args] = process.argv.slice(2);
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
const stdin = args.includes('--body-file=-') ? fs.readFileSync(0, 'utf8') : '';
fs.appendFileSync(cfg.log, JSON.stringify({ args, stdin }) + '\\n');
const cmd = args.slice(0, 2).join(' ');
if (cmd === 'api user') process.stdout.write('dev-a\\n');
else if (cmd === 'label list') process.stdout.write('');
else if (cmd === 'pr list') process.stdout.write('[]');
else if (cmd === 'api graphql' && cfg.pr) process.stdout.write(graphql(JSON.parse(fs.readFileSync(0, 'utf8')).query, JSON.parse(fs.readFileSync(cfg.pr, 'utf8'))));
else if (cfg.pr && args.includes('--method=POST') && args[1].endsWith('/reviews')) post(JSON.parse(fs.readFileSync(0, 'utf8')));
else if (cmd === 'pr create') process.stdout.write('Creating pull request\\n' + cfg.url + '\\n');
else { process.stderr.write('fake gh: ' + cmd + '\\n'); process.exitCode = 2; }
function graphql(query, pr) {
  const repository = query.includes('pullRequests(') ? { pullRequests: { totalCount: 1, nodes: [pr] } } : query.includes('object(expression:') ? { submodules: null, attributes: null } : { pullRequest: pr };
  return JSON.stringify({ data: { viewer: { login: 'dev-a' }, repository } });
}
/** Như GitHub: nhận cả bản review vào PR. Có file \`cfg.lose\` thì vẫn nhận, nhưng \`gh\` mất mạng trước khi có câu trả lời. */
function post({ body, comments, event, commit_id }) {
  const pr = JSON.parse(fs.readFileSync(cfg.pr, 'utf8'));
  const n = pr.reviews.nodes.length + 1;
  const url = pr.url + '#pullrequestreview-' + n;
  const base = { createdAt: new Date().toISOString(), url, author: { __typename: 'User', login: 'dev-a' } };
  pr.reviews.nodes.push({ ...base, id: 'R' + n, state: 'COMMENTED', body, submittedAt: base.createdAt, event, commit_id });
  comments.forEach((c, i) => pr.reviewThreads.nodes.push({ id: 'T' + n + i, isResolved: false, isOutdated: false, path: c.path, line: c.line,
    comments: { pageInfo: pr.reviews.pageInfo, nodes: [{ ...base, id: 'L' + n + i, state: 'SUBMITTED', body: c.body, diffHunk: '@@ -1 +1 @@', pullRequestReview: { id: 'R' + n } }] } }));
  fs.writeFileSync(cfg.pr, JSON.stringify(pr));
  if (fs.existsSync(cfg.lose)) { process.stderr.write('error connecting to api.github.com\\n'); process.exitCode = 1; }
  else process.stdout.write(JSON.stringify({ html_url: url }));
}
`;

/**
 * Shim `gh` (`.cmd` trên Windows) gọi node với script giả, `pr create` in `url`; thư mục ASCII để `.cmd` không vướng bảng mã.
 * `pr`: PR đang mở duy nhất của repo, theo khuôn GraphQL của GitHub; `setPr` đổi nó giữa chừng, `pr()` đọc lại cả phần app đã đăng.
 * `loseReply(true)`: từ đó bản review vẫn tới PR nhưng `gh` không nhận được câu trả lời.
 */
export function fakeGh(url: string, pr?: object): { ghPath: string; calls: () => { args: string[]; stdin: string }[]; setPr: (pr: object) => void; pr: <T>() => T; loseReply: (on: boolean) => void } {
  const dir = tmp('aidev-gh-');
  const log = path.join(dir, 'calls.jsonl');
  const cfg = path.join(dir, 'cfg.json');
  const script = path.join(dir, 'fake-gh.mjs');
  const prFile = path.join(dir, 'pr.json');
  const setPr = (next: object) => fs.writeFileSync(prFile, JSON.stringify(next));
  const lose = path.join(dir, 'lose');
  const loseReply = (on: boolean) => (on ? fs.writeFileSync(lose, '') : fs.rmSync(lose, { force: true }));
  const readPr = <T>() => JSON.parse(fs.readFileSync(prFile, 'utf8')) as T;
  if (pr) setPr(pr);
  fs.writeFileSync(cfg, JSON.stringify({ log, url, lose, ...(pr && { pr: prFile }) }));
  fs.writeFileSync(script, FAKE_GH);
  let ghPath: string;
  if (process.platform === 'win32') {
    ghPath = path.join(dir, 'gh.cmd');
    fs.writeFileSync(ghPath, `@"${process.execPath}" "${script}" "${cfg}" %*\r\n`);
  } else {
    ghPath = path.join(dir, 'gh');
    fs.writeFileSync(ghPath, `#!/bin/sh\nexec "${process.execPath}" "${script}" "${cfg}" "$@"\n`, { mode: 0o755 });
  }
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { args: string[]; stdin: string }) : []);
  return { ghPath, calls, setPr, pr: readPr, loseReply };
}

/**
 * Đặt cỡ nội dung của cửa sổ chứa `page`. Cửa sổ làm việc mở phóng to lúc vẽ xong (F16 R30), nên chờ nó hiện rồi bỏ phóng to;
 * đặt cỡ lúc đang phóng to thì Windows bỏ qua.
 */
export async function setWindowSize(app: ElectronApplication, page: Page, width: number, height: number): Promise<void> {
  const win = await app.browserWindow(page);
  await expect.poll(() => win.evaluate((w) => w.isVisible()), { timeout: 60_000 }).toBe(true);
  await win.evaluate((w, size) => {
    if (w.isMaximized()) w.unmaximize();
    w.setContentSize(size.width, size.height);
  }, { width, height });
}

/** Bố cục `wide` (≥ 1 100 px, F16 R15), cỡ 1280×800 như ảnh chuẩn: màn hình của runner CI hẹp hơn (1 024 px). */
export async function useWideLayout(app: ElectronApplication, page: Page): Promise<void> {
  await setWindowSize(app, page, 1280, 800);
  await expect(page.locator('.shell')).toHaveAttribute('data-layout', 'wide');
}

/** Khởi động bản E2E với `env` thêm vào env của test (bỏ token `gh` của máy) và đối số `args`; cửa sổ như lúc app tự mở. */
export async function open(env: Record<string, string>, args: string[] = []): Promise<{ app: ElectronApplication; win: Page }> {
  expect(fs.existsSync(EXE), `thiếu ${EXE} — chạy pack:dir:e2e trước`).toBe(true);
  // Không để `gh` thật của máy (nếu có) thấy token.
  const drop = new Set(['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GH_HOST']);
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !drop.has(k.toUpperCase())));
  const app = await electron.launch({
    executablePath: EXE,
    args,
    env: { ...base, ...env, AIDEV_AUDIT_KEY_HEX: randomBytes(32).toString('hex') },
  });
  const win = await app.firstWindow();
  await app.evaluate(() => (globalThis as unknown as { __aidevE2E: Hooks }).__aidevE2E.engineReady());
  return { app, win };
}

/** Như `open`, rồi đặt cửa sổ chính về 1280×800. */
export async function launch(env: Record<string, string>, args: string[] = []): Promise<{ app: ElectronApplication; win: Page }> {
  const { app, win } = await open(env, args);
  await useWideLayout(app, win);
  return { app, win };
}

/**
 * Mở lại trang để UI đọc cài đặt mới, chờ khung app hiện: chữ nạp sau khi trang tải xong (T-05-64), mà phím tắt chỉ có khi khung đã hiện.
 * Chỉ chờ `lang` thì chưa đủ, vì `index.html` ghi sẵn `vi`.
 */
export async function reopen(win: Page, lang: string): Promise<void> {
  await win.reload();
  await expect(win.locator('.shell')).toBeVisible();
  await expect(win.locator('html')).toHaveAttribute('lang', lang);
}

/** Tiếng Việt, vai trò → provider giả (`models`: vai trò cần model khác `small`), project đã thêm và tin cậy lệnh `.aidev/`; mở lại trang để UI đọc cài đặt mới. */
export async function prepare(win: Page, repo: string, roles: readonly string[], settings: Record<string, unknown> = {}, models: Record<string, string> = {}): Promise<string> {
  const fake = (model: string) => ({ chain: [{ provider: 'fake', model }] });
  await call(win, 'settings.update', { ...settings, general: { language: 'vi' }, agents: { roles: Object.fromEntries([...['assistant', ...roles].map((r) => [r, fake('small')]), ...Object.entries(models).map(([r, m]) => [r, fake(m)])]) } });
  const { project } = await call<{ project: { id: string } }>(win, 'project.register', { path: repo });
  const info = await call<{ configSha: string; commandsHash: string }>(win, 'project.trustInfo', { projectId: project.id });
  await call(win, 'project.trust', { projectId: project.id, configSha: info.configSha, commandsHash: info.commandsHash });
  await reopen(win, 'vi');
  return project.id;
}

/** Tin cậy workflow project `id` ở commit cấu hình mặc định; chỉ dùng cho workflow viết prompt thẳng trong bước, không gọi lệnh của repo. */
export async function trustWorkflow(win: Page, projectId: string, id: string): Promise<void> {
  const info = await call<{ configSha: string; file: { path: string; sha256: string } }>(win, 'workflow.trustInfo', { projectId, id });
  await call(win, 'workflow.trust', { projectId, id, configSha: info.configSha, files: [{ kind: 'workflow', path: info.file.path, sha256: info.file.sha256 }] });
}

/** Màn Projects › project `name` › tab `tab`. */
export async function openProjectTab(win: Page, name: string, tab: string): Promise<void> {
  await win.keyboard.press('Control+3');
  await expect(win.locator('.shell-iconbar-button[data-screen="projects"]')).toHaveAttribute('aria-current', 'page');
  await win.locator('.shell-sidebar').getByText(name, { exact: true }).filter({ visible: true }).first().click();
  // Cửa sổ dưới 1 100 px: danh mục tab là ô chọn "Mục" (F12 R23).
  const select = win.locator('.pj-tab-select select');
  await expect(win.getByRole('tab', { name: tab }).or(select)).toBeVisible();
  if (await select.isVisible()) {
    await select.selectOption({ label: tab });
    await expect(win.locator('.pj-tab-content:visible')).toHaveAccessibleName(tab);
    return;
  }
  await win.getByRole('tab', { name: tab }).click();
  await expect(win.getByRole('tab', { name: tab, selected: true })).toBeVisible();
}

/** Mở session `title` ở màn Sessions (bấm hàng trong cây), chờ header của nó. */
export async function openSession(win: Page, title: string): Promise<void> {
  await win.keyboard.press('Control+1');
  await win.locator('.shell-sidebar').getByRole('treeitem', { name: new RegExp(title) }).first().click();
  await expect(win.getByRole('heading', { level: 2, name: title })).toBeVisible();
}

type Steps = { items: { stepId: string; state: string; attempts: number }[] };
export const stepItems = async (win: Page, sessionId: string): Promise<Steps['items']> => (await call<Steps>(win, 'session.steps', { sessionId })).items;
export const stepStates = async (win: Page, sessionId: string): Promise<Record<string, string>> =>
  Object.fromEntries((await stepItems(win, sessionId)).map((s) => [s.stepId, s.state]));

/** Id các session gốc của project. */
export async function sessionIds(win: Page, projectId: string): Promise<string[]> {
  const { projects } = await call<{ projects: { roots: { id: string }[] }[] }>(win, 'session.tree', { projectId });
  return projects.flatMap((x) => x.roots.map((r) => r.id));
}
