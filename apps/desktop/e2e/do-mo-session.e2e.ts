/// <reference lib="dom" />
// Nhánh đo, không merge: thời gian từ lúc bấm Bắt đầu tới lúc màn session hiện, theo từng chặng.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { cleanupTmp, git, launch, prepare, tmp } from './packaged.ts';

const LOG = path.join(os.tmpdir(), 'aidev-timing.jsonl');
type Call = { name: string; t0: number; t1: number };
type W = Window & { __calls: Call[]; __m: { click: number; closed: number; shown: number; real: number } };

test.describe.configure({ timeout: 900_000 });
test.afterAll(cleanupTmp);

async function one(win: Page, label: string, projectId: string, wf: RegExp): Promise<void> {
  const title = `đo ${label} ${Date.now()}`;
  await win.keyboard.press('Control+N');
  const dlg = win.getByRole('dialog').filter({ has: win.locator('.ns-start') });
  await dlg.getByRole('combobox').first().selectOption(projectId);
  await dlg.getByRole('radio', { name: wf }).check();
  await dlg.locator('textarea').first().fill(title);
  const t = Date.now();
  await win.waitForFunction(() => document.querySelector('.ns-start')?.getAttribute('aria-disabled') === 'false', undefined, { timeout: 90_000, polling: 'raf' });
  const ready = Date.now() - t;
  await win.waitForTimeout(500);
  const before = fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { k: string; cmd?: string; ms: number }).filter((x) => x.k === 'gh') : [];
  console.log(`DO|gh trước khi bấm (${label}): ${before.map((x) => `${x.cmd} ${Math.round(x.ms)}`).join(' | ') || 'chưa xong hoặc không gọi'}`);
  fs.rmSync(LOG, { force: true });
  await win.evaluate((text) => {
    const w = window as unknown as W;
    w.__calls.length = 0;
    w.__m = { click: 0, closed: 0, shown: 0, real: 0 };
    document.querySelector('.ns-start')?.addEventListener('click', () => (w.__m.click = performance.now()), { capture: true, once: true });
    const tick = () => {
      const m = w.__m;
      const now = performance.now();
      if (m.click && !m.closed && !document.querySelector('.ns-dialog')) m.closed = now;
      if (m.click && !m.shown && [...document.querySelectorAll('.shell-main h2, .shell-main .ch, .shell-main .sv')].some((e) => e.textContent?.includes(text) && (e as HTMLElement).offsetParent !== null)) m.shown = now;
      if (m.click && !m.real && [...document.querySelectorAll('.shell-main .ch, .shell-main .sv')].some((e) => e.textContent?.includes(text) && (e as HTMLElement).offsetParent !== null)) m.real = now;
      if (!m.closed || !m.shown || !m.real) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, title);
  await dlg.locator('button.ns-start').click();
  await win.waitForFunction(() => (window as unknown as W).__m.shown > 0 && (window as unknown as W).__m.closed > 0 && (window as unknown as W).__m.real > 0, undefined, { timeout: 120_000 });
  const { m, calls } = await win.evaluate(() => ({ m: (window as unknown as W).__m, calls: [...(window as unknown as W).__calls] }));
  const r = (n: number) => Math.round(n);
  const rows = fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { k: string; stage?: string; cmd?: string; ms: number }) : [];
  const lastStage = rows.findIndex((x) => x.stage === 'db');
  const gits = rows.slice(0, lastStage + 1).filter((x) => x.k === 'git');
  console.log(`DO|${label}|nút sẵn sàng ${ready}|đóng hộp ${r(m.closed - m.click)}|màn session ${r(m.shown - m.click)}|session thật ${r(m.real - m.click)}`);
  console.log(`DO|  UI: ${calls.filter((c) => c.t0 < m.real).map((c) => `${c.name} ${r(c.t0 - m.click)}→${c.t1 < 0 ? '…' : r(c.t1 - m.click)}`).join('; ')}`);
  console.log(`DO|  engine: ${rows.filter((x) => x.k === 'create').map((x) => `${x.stage} ${r(x.ms)}`).join('; ')}; git ${gits.length} lệnh, tổng ${r(gits.reduce((a, x) => a + x.ms, 0))}`);
  const gh = rows.filter((x) => x.k === 'gh') as unknown as { cmd: string; ms: number; code: number }[];
  console.log(`DO|  gh: ${gh.map((x) => `${x.cmd} ${r(x.ms)} (exit ${x.code})`).join(' | ') || 'không gọi'}`);
  const at = rows as unknown as { k: string; stage?: string; cmd?: string; ms: number; at: number }[];
  const t0 = at.length ? Math.min(...at.map((x) => x.at - x.ms)) : 0;
  console.log(`DO|  trình tự: ${at.slice(0, lastStage + 1).filter((x) => x.k !== 'create').map((x) => `${(x.k === 'gh' ? 'GH ' : '') + (x.cmd ?? '').slice(0, 22)} @${r(x.at - x.ms - t0)}+${r(x.ms)}`).join(' | ')}`);
  await win.waitForTimeout(4000);
}

test('đo', async () => {
  const root = tmp('aidev do ');
  const src = path.join(root, 'loom');
  for (let i = 0; i < 1; i++) git(root, 'clone', '-q', 'https://github.com/muilb/aidev-loom', src);
  for (let i = 0; i < 4; i++) {
    const t = Date.now();
    execFileSync('git', ['fetch', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main'], { cwd: src, stdio: 'pipe' });
    console.log(`DO|git fetch github thật ${Date.now() - t}`);
  }
  git(src, 'config', 'user.name', 'aidev e2e');
  git(src, 'config', 'user.email', 'e2e@example.test');
  fs.mkdirSync(path.join(src, '.aidev'), { recursive: true });
  fs.writeFileSync(path.join(src, '.aidev', 'checks.yaml'), 'schema: aidev/checks@1\nchecks:\n  unit: { run: "git --version", timeout: 60 }\n');
  git(src, 'add', '-A');
  git(src, 'commit', '-q', '-m', 'aidev');
  const bare = path.join(root, 'remote.git');
  git(root, 'clone', '-q', '--bare', src, bare);
  git(src, 'remote', 'set-url', 'origin', bare);
  git(src, 'fetch', '-q', 'origin');
  const repo = git(src, 'rev-parse', '--show-toplevel').replaceAll('/', path.sep);
  const session = async (label: string, env: Record<string, string>, n: number, fetchAgain = false) => {
    const { app, win } = await launch({ AIDEV_HOME: tmp('aidev do home '), ...env });
    try {
      const projectId = await prepare(win, repo, ['planner', 'implementer', 'assistant', 'reviewer']);
      for (let i = 1; i <= n; i++) await one(win, `${label}: implement ${i}`, projectId, /^Thực hiện một thay đổi/);
      if (!fetchAgain) return;
      await win.waitForTimeout(65_000);
      await one(win, `${label}: implement ${n + 1} (fetch lại)`, projectId, /^Thực hiện một thay đổi/);
    } finally {
      await app.close();
    }
  };
  // Lần gọi `gh` đầu tiên trên máy nằm ở đây: chưa đăng nhập, không ra mạng.
  await session('chưa đăng nhập', { GH_CONFIG_DIR: tmp('aidev-gh-config-') }, 3, true);
  const token = process.env['DO_GH_TOKEN'] ?? '';
  const raw = (label: string, args: string[], env: Record<string, string>) => {
    const ms: number[] = [];
    for (let i = 0; i < 6; i++) {
      const t = performance.now();
      try {
        execFileSync('gh', args, { stdio: 'pipe', env: { ...process.env, ...env } });
      } catch {}
      ms.push(Math.round(performance.now() - t));
    }
    console.log(`DO|gh trực tiếp|${label}|${ms.join(' ')}`);
  };
  raw('--version', ['--version'], {});
  raw('api rate_limit (có mạng)', ['api', 'rate_limit', '--jq', '.rate.limit'], { GH_TOKEN: token });
  // `gh` thật ra mạng thật và trả một login: token của máy CI không hỏi được `user`, nên shim đổi sang `rate_limit`.
  const dir = tmp('aidev-gh-');
  const real = execFileSync('where', ['gh'], { encoding: 'utf8' }).split(/\r?\n/)[0];
  const shim = path.join(dir, 'gh.cmd');
  fs.writeFileSync(shim, `@if not "%~1"=="api" exit /b 1\r\n@"${real}" api rate_limit --jq .rate.limit\r\n`);
  console.log(`DO|shim: ${execFileSync('cmd', ['/d', '/c', shim, 'api', 'user'], { encoding: 'utf8', env: { ...process.env, GH_TOKEN: token } }).trim()}`);
  await session('đã đăng nhập', { GH_TOKEN: token, AIDEV_E2E_GH: shim, GH_CONFIG_DIR: tmp('aidev-gh-config-') }, 4);
});
