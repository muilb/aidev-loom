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
  console.log(`DO|  git: ${gits.map((x) => `${x.cmd} ${r(x.ms)}`).join(' | ')}`);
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
  const { app, win } = await launch({ AIDEV_HOME: tmp('aidev do home ') });
  try {
    const projectId = await prepare(win, repo, ['planner', 'implementer', 'assistant', 'reviewer']);
    for (const lang of ['vi', 'ja']) {
      await win.evaluate((l) => (window as unknown as { aidev: { call(n: string, i: unknown): Promise<unknown> } }).aidev.call('settings.update', { general: { language: l } }), lang);
      await win.reload();
      await win.waitForTimeout(3000);
      await win.keyboard.press('Control+N');
      const dlg = win.getByRole('dialog').filter({ has: win.locator('.ns-start') });
      await dlg.getByRole('combobox').first().selectOption(projectId);
      await dlg.getByRole('radio', { name: /^Thực hiện một thay đổi/ }).check();
      await dlg.locator('textarea').first().fill('Thêm validate email cho form đăng ký\nChỉ sửa phần client, giữ nguyên API.');
      await win.waitForFunction(() => document.querySelector('.ns-start')?.getAttribute('aria-disabled') === 'false', undefined, { timeout: 90_000 });
      await dlg.locator('button.ns-start').click();
      await win.waitForTimeout(700);
      const b = (await win.screenshot({ type: 'jpeg', quality: 45 })).toString('base64');
      for (let i = 0; i < b.length; i += 4000) console.log(`IMG|${lang}|${b.slice(i, i + 4000)}`);
      await win.waitForTimeout(8000);
    }
  } finally {
    await app.close();
  }
});
