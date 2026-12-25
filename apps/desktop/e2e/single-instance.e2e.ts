/// <reference lib="dom" />
// T-16-38 trên bản đóng gói E2E: mở exe lần hai (F16 R22). Cùng `AIDEV_HOME` → lần sau tự thoát, app đang chạy hiện cửa sổ
// chính, vẫn một engine; khác `AIDEV_HOME` → chạy song song. Khoá của engine: `engine-host/test/engine-lock.test.ts`.
import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import type { ElectronApplication } from '@playwright/test';
import { EXE, cleanupTmp, launch, tmp } from './packaged.ts';

type Hooks = { simulateSlots(running: number, queued: number): number; slotsPushes(): number; trayVisible(): boolean; engineState(): string };
type G = { __aidevE2E: Hooks };

test.describe.configure({ timeout: 180_000 });
test.afterAll(cleanupTmp);

/** Tên event trong log JSON của main (mọi lần chạy trên `home` ghi chung một file). */
const events = (home: string): string[] => {
  const dir = path.join(home, 'logs');
  return fs
    .readdirSync(dir)
    .filter((f) => f.startsWith('main-'))
    .flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean))
    .map((l) => (JSON.parse(l) as { event: string }).event);
};
const count = (home: string, event: string) => events(home).filter((e) => e === event).length;
const visible = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible()));

/** Mở exe như người dùng bấm đúp lần nữa (không qua Playwright); trả mã thoát. */
const openAgain = (home: string): Promise<number | null> =>
  new Promise((resolve, reject) => {
    const child: ChildProcess = spawn(EXE, [], { env: { ...process.env, AIDEV_HOME: home }, stdio: 'ignore' });
    const timer = setTimeout(() => (child.kill(), reject(new Error('lần mở thứ hai không tự thoát'))), 60_000);
    child.once('error', reject);
    child.once('exit', (code) => (clearTimeout(timer), resolve(code)));
  });

test('AC-16-17: app đang ở khay, mở exe lần nữa cùng AIDEV_HOME → lần sau tự thoát, cửa sổ chính hiện lên, vẫn một engine', async () => {
  const home = tmp('aidev e2e hai lan ');
  const { app } = await launch({ AIDEV_HOME: home });
  try {
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as G).__aidevE2E.slotsPushes())).toBeGreaterThan(0);
    await app.evaluate(() => (globalThis as unknown as G).__aidevE2E.simulateSlots(1, 0));
    await expect.poll(() => visible(app), { timeout: 60_000 }).toEqual([true]);
    await app.evaluate(({ BrowserWindow }) => void BrowserWindow.getAllWindows()[0]?.close());
    await expect.poll(() => visible(app)).toEqual([false]);

    expect(await openAgain(home)).toBe(0);
    await expect.poll(() => visible(app)).toEqual([true]);
    expect(await app.evaluate(() => (globalThis as unknown as G).__aidevE2E.trayVisible())).toBe(false);
    expect(await app.evaluate(() => (globalThis as unknown as G).__aidevE2E.engineState())).toBe('ready');
    expect(count(home, 'app:already-running')).toBe(1);
    expect(count(home, 'app:second-instance')).toBe(1);
    expect(count(home, 'engine:spawn')).toBe(1);
  } finally {
    await app.evaluate(() => (globalThis as unknown as G).__aidevE2E.simulateSlots(0, 0));
    await app.close();
  }
});

test('AC-16-17: hai AIDEV_HOME khác nhau vẫn chạy song song', async () => {
  const a = await launch({ AIDEV_HOME: tmp('aidev e2e nha a ') });
  try {
    const b = await launch({ AIDEV_HOME: tmp('aidev e2e nha b ') });
    try {
      const state = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as G).__aidevE2E.engineState());
      expect([await state(a.app), await state(b.app)]).toEqual(['ready', 'ready']);
    } finally {
      await b.app.close();
    }
  } finally {
    await a.app.close();
  }
});
