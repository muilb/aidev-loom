/// <reference lib="dom" />
// T-04-35 trên bản đóng gói E2E (F16 R29, 01 §2 ý 2): giết tiến trình engine → cửa sổ hiện dòng báo "Engine đã dừng…",
// main tự mở engine mới, dòng báo tự mất; Engine API và push chạy lại mà không cần mở lại cửa sổ; engine cũ không còn.
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { call, cleanupTmp, launch, tmp } from './packaged.ts';

type Hooks = { engineReady(): Promise<{ pid: number }>; engineState(): string; slotsPushes(): number };
type G = { __aidevE2E: Hooks };

test.describe.configure({ timeout: 180_000 });
test.afterAll(cleanupTmp);

/** Tên event trong log JSON của main. */
const events = (home: string): string[] => {
  const dir = path.join(home, 'logs');
  return fs
    .readdirSync(dir)
    .filter((f) => f.startsWith('main-'))
    .flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean))
    .map((l) => (JSON.parse(l) as { event: string }).event);
};
const count = (home: string, event: string): number => events(home).filter((e) => e === event).length;
const alive = (pid: number): boolean => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

test('AC-16-26: giết tiến trình engine → dòng báo hiện ở cửa sổ, engine chạy lại, dòng báo mất, ping và push chạy lại', async () => {
  const home = tmp('aidev e2e engine chay lai ');
  const { app, win } = await launch({ AIDEV_HOME: home });
  try {
    const first = await app.evaluate(() => (globalThis as unknown as G).__aidevE2E.engineReady());
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as G).__aidevE2E.slotsPushes())).toBeGreaterThan(0);
    const pushesBefore = await app.evaluate(() => (globalThis as unknown as G).__aidevE2E.slotsPushes());
    const banner = win.getByRole('region', { name: /Kết nối engine|エンジンとの接続/ });
    await expect(banner).toHaveCount(0);

    process.kill(first.pid);
    await expect(banner).toBeVisible({ timeout: 10_000 });
    await expect(banner).toHaveCount(0, { timeout: 60_000 });

    await expect.poll(() => app.evaluate(() => (globalThis as unknown as G).__aidevE2E.engineState())).toBe('ready');
    const second = await app.evaluate(() => (globalThis as unknown as G).__aidevE2E.engineReady());
    expect(second.pid).not.toBe(first.pid);
    expect(alive(first.pid)).toBe(false);
    await expect(call<{ pong: boolean }>(win, 'ping', {})).resolves.toMatchObject({ pong: true });
    // Topic `slots` được main đăng ký lại trên engine mới: push tới lại mà cửa sổ không phải subscribe lại.
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as G).__aidevE2E.slotsPushes())).toBeGreaterThan(pushesBefore);
    expect(count(home, 'engine:spawn')).toBe(2);
    expect(count(home, 'engine:down')).toBe(1);
  } finally {
    await app.close();
  }
});
