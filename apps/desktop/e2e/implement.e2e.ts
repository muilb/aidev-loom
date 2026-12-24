/// <reference lib="dom" />
// T-06-41 (kế hoạch Phase 2 §3 tiêu chí 1): workflow built-in `implement` trên bản đóng gói E2E, engine thật + git thật.
// Không mạng (plan F10 Q8): remote là repo bare cục bộ, `gh` là script giả (`.cmd` gọi node) ghi lại đối số và in link PR.
// Provider giả chạy theo kịch bản `aidev/fake-script@1` (như `aidev-cli --fake-script`, T-06-36): `code` ghi file vào
// worktree để check `unit` đạt. Bản E2E nhận đường dẫn kịch bản và `gh` giả qua env `AIDEV_E2E_FAKE_SCRIPT` / `AIDEV_E2E_GH`,
// chỉ đọc khi hằng build `__AIDEV_E2E__` bật (engine-host `e2e-deps.ts`; bản phát hành không có, test bundle-release).
// Tạo session, duyệt thẻ và mở link PR đều đi qua UI; chỉ phần chuẩn bị (vai trò → fake, tin cậy lệnh) gọi API như
// project-workflow.e2e.ts.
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

const PR_URL = 'https://github.example/o/r/pull/41';
const REQUEST = 'E2E implement: add ok.txt';
const SCRIPT = `schema: aidev/fake-script@1
steps:
  plan:
    - text: "Plan E2E: thêm ok.txt, sửa a.ts"
  code:
    - text: "E2E đã sửa a.ts và thêm ok.txt"
      files:
        a.ts: "export const a = 2;\\n"
        ok.txt: "ok\\n"
`;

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
else if (cmd === 'pr create') process.stdout.write('Creating pull request\\n' + cfg.url + '\\n');
else { process.stderr.write('fake gh: ' + cmd + '\\n'); process.exitCode = 2; }
`;

type Hooks = { engineReady(): Promise<unknown>; shellOpened(): { kind: string; target: string }[] };
type Bridge = { aidev: { call(name: string, input: unknown): Promise<unknown> } };
const call = <T>(win: Page, name: string, input: unknown): Promise<T> =>
  win.evaluate(([n, i]) => (window as unknown as Bridge).aidev.call(n as string, i), [name, input] as const) as Promise<T>;

const dirs: string[] = [];
const tmp = (prefix: string): string => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(d);
  return d;
};

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** Repo (clone của remote bare cục bộ, đường dẫn có khoảng trắng): check `unit` đạt khi `ok.txt` đã commit. */
function fixture(): { root: string; repo: string; bare: string } {
  const root = tmp('aidev impl ');
  const dir = path.join(root, 'repo e2e');
  fs.mkdirSync(path.join(dir, '.aidev'), { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.name', 'aidev e2e');
  git(dir, 'config', 'user.email', 'e2e@example.test');
  fs.writeFileSync(path.join(dir, '.aidev', 'checks.yaml'), 'schema: aidev/checks@1\nchecks:\n  unit: { run: "git ls-files --error-unmatch ok.txt", timeout: 60 }\n');
  fs.writeFileSync(path.join(dir, 'a.ts'), 'export const a = 1;\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  const bare = path.join(root, 'remote.git');
  git(root, 'init', '-q', '--bare', '-b', 'main', bare);
  git(dir, 'remote', 'add', 'origin', bare);
  git(dir, 'push', '-q', '-u', 'origin', 'main');
  // Thư mục gốc repo đúng như git báo (tránh lệch 8.3 / hoa thường so với `project.register`).
  return { root, repo: git(dir, 'rev-parse', '--show-toplevel').replaceAll('/', path.sep), bare };
}

/** Shim `gh` (`.cmd` trên Windows) gọi node với script giả; thư mục ASCII để `.cmd` không vướng bảng mã. */
function fakeGh(): { ghPath: string; calls: () => { args: string[]; stdin: string }[] } {
  const dir = tmp('aidev-gh-');
  const log = path.join(dir, 'calls.jsonl');
  const cfg = path.join(dir, 'cfg.json');
  const script = path.join(dir, 'fake-gh.mjs');
  fs.writeFileSync(cfg, JSON.stringify({ log, url: PR_URL }));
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
  return { ghPath, calls };
}

async function launch(env: Record<string, string>): Promise<{ app: ElectronApplication; win: Page }> {
  expect(fs.existsSync(EXE), `thiếu ${EXE} — chạy pack:dir:e2e trước`).toBe(true);
  // Không để `gh` thật của máy (nếu có) thấy token.
  const drop = new Set(['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GH_HOST']);
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !drop.has(k.toUpperCase())));
  const app = await electron.launch({
    executablePath: EXE,
    env: { ...base, ...env, AIDEV_AUDIT_KEY_HEX: randomBytes(32).toString('hex') },
  });
  const win = await app.firstWindow();
  await app.evaluate(() => (globalThis as unknown as { __aidevE2E: Hooks }).__aidevE2E.engineReady());
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setContentSize(1280, 800));
  await expect(win.locator('.shell')).toHaveAttribute('data-layout', 'wide');
  return { app, win };
}

/** Tiếng Việt, `planner` / `implementer` → provider giả, project đã thêm và tin cậy lệnh check; mở lại trang. */
async function prepare(win: Page, repo: string): Promise<string> {
  const fake = { chain: [{ provider: 'fake', model: 'small' }] };
  await call(win, 'settings.update', { general: { language: 'vi' }, agents: { roles: { planner: fake, implementer: fake } } });
  const { project } = await call<{ project: { id: string } }>(win, 'project.register', { path: repo });
  const info = await call<{ configSha: string; commandsHash: string }>(win, 'project.trustInfo', { projectId: project.id });
  await call(win, 'project.trust', { projectId: project.id, configSha: info.configSha, commandsHash: info.commandsHash });
  await win.reload();
  await expect(win.locator('html')).toHaveAttribute('lang', 'vi');
  return project.id;
}

type Steps = { items: { stepId: string; state: string; attempts: number }[] };
const stepStates = async (win: Page, sessionId: string) =>
  Object.fromEntries((await call<Steps>(win, 'session.steps', { sessionId })).items.map((s) => [s.stepId, s.state]));

// Khởi động exe dưới Playwright mất tới ~30 s trên máy dev; worktree + check + push thêm vài chục giây.
test.describe.configure({ timeout: 240_000 });

test.afterAll(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test('T-06-41, M2: implement từ UI với provider giả → check pass → duyệt trên thẻ → PR qua `gh` giả, thấy link PR (remote bare, không mạng)', async () => {
  const p = fixture();
  const gh = fakeGh();
  const scriptFile = path.join(tmp('aidev impl script '), 'kịch bản.yaml');
  fs.writeFileSync(scriptFile, SCRIPT);
  const home = tmp('aidev impl home ');
  const { app, win } = await launch({ AIDEV_HOME: home, AIDEV_E2E_FAKE_SCRIPT: scriptFile, AIDEV_E2E_GH: gh.ghPath, GH_CONFIG_DIR: tmp('aidev-gh-config-') });
  try {
    const projectId = await prepare(win, p.repo);

    // F02 R1: Ctrl+N → Session mới → workflow built-in `implement`, yêu cầu, Bắt đầu.
    await win.keyboard.press('Control+N');
    const dlg = win.getByRole('dialog', { name: 'Session mới' });
    await dlg.getByRole('combobox', { name: 'Project' }).selectOption(projectId);
    await dlg.getByRole('radio', { name: /^Thực hiện một thay đổi/ }).check();
    await dlg.getByRole('textbox', { name: 'Yêu cầu' }).fill(REQUEST);
    const start = dlg.getByRole('button', { name: 'Bắt đầu' });
    await expect(start).toHaveAttribute('aria-disabled', 'false');
    await start.click();
    await expect(dlg).toBeHidden();

    // plan → code (ghi file theo kịch bản) → commit → check `unit` đạt lần đầu → chờ duyệt ở `approve`.
    const card = win.getByRole('region', { name: 'Cần bạn · Duyệt thay đổi' });
    await expect(card).toBeVisible({ timeout: 120_000 });
    const { projects } = await call<{ projects: { roots: { id: string }[] }[] }>(win, 'session.tree', { projectId });
    const ids = projects.flatMap((x) => x.roots.map((r) => r.id));
    expect(ids).toHaveLength(1);
    const sessionId = ids[0] ?? '';
    expect(await call<{ state: string; waitingFor: string | null; currentStepId: string | null }>(win, 'session.get', { sessionId })).toMatchObject({
      state: 'waiting', waitingFor: 'approval', currentStepId: 'approve',
    });
    expect(await stepStates(win, sessionId)).toMatchObject({ plan: 'passed', 'approve-plan': 'skipped', code: 'passed', commit: 'passed', test: 'passed' });
    expect((await call<Steps>(win, 'session.steps', { sessionId })).items.find((s) => s.stepId === 'test')?.attempts).toBe(1);
    // Tóm tắt diff ("Thay đổi: 2 file") và kết quả check trên thẻ cần engine nối `session.diff` / `session.checks` (T-03-12,
    // T-03-10, còn `todo`): bản đóng gói hiện báo `unsupported`. Check đạt kiểm qua `session.steps` ở trên, hai file kiểm trên
    // remote bare ở cuối; khi hai task đó xong thì thêm kiểm trên thẻ.
    // Chưa duyệt → chưa đẩy branch, chưa gọi `gh pr create`.
    expect(gh.calls().some((c) => c.args[0] === 'pr' && c.args[1] === 'create')).toBe(false);

    // F09: duyệt ngay trên thẻ → policy (tự chèn) → `git.pr` đẩy lên remote bare + `gh pr create` → succeeded.
    await card.getByRole('button', { name: /^Duyệt/ }).click();
    await expect.poll(async () => (await call<{ state: string }>(win, 'session.get', { sessionId })).state, { timeout: 120_000 }).toBe('succeeded');
    expect(await stepStates(win, sessionId)).toMatchObject({ approve: 'passed', policy: 'passed', pr: 'passed' });

    // F03 R1c: dòng git của header có link PR; bấm → main định mở đúng URL (bản E2E chỉ ghi lại, không mở trình duyệt).
    const prLink = win.getByRole('link', { name: 'Mở PR' });
    await expect(prLink).toHaveAttribute('href', PR_URL, { timeout: 30_000 });
    await prLink.click();
    await expect
      .poll(() => app.evaluate(() => (globalThis as unknown as { __aidevE2E: Hooks }).__aidevE2E.shellOpened()))
      .toContainEqual({ kind: 'url', target: PR_URL });

    // Q8: chỉ `gh` giả được gọi; branch theo login giả lên remote bare, có file agent ghi.
    const create = gh.calls().find((c) => c.args[0] === 'pr' && c.args[1] === 'create');
    expect(create?.args).toContain('--body-file=-');
    const branch = create?.args.find((a) => a.startsWith('--head='))?.slice('--head='.length) ?? '';
    expect(branch).toMatch(/^aidev\/dev-a\//);
    const pushed = git(p.root, 'ls-remote', p.bare, `refs/heads/${branch}`).split(/\s+/)[0] ?? '';
    expect(pushed).toMatch(/^[0-9a-f]{40}$/);
    expect(git(p.root, '--git-dir', p.bare, 'show', `${pushed}:ok.txt`)).toBe('ok');
    expect(git(p.root, '--git-dir', p.bare, 'show', `${pushed}:a.ts`)).toBe('export const a = 2;');
  } finally {
    await app.close();
  }
});
