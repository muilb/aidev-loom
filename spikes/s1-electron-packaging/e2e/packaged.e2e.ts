/// <reference lib="dom" />
// S8: mở bản đóng gói bằng Playwright `_electron`, kiểm tiêu đề, gọi API preload, đợi engine (utilityProcess)
// trả kết quả qua MessagePort, kiểm hardening renderer, đóng app. Không gọi model (mode smoke) → chạy được trên CI.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, test } from '@playwright/test';
import type { SpikeApi, SpikeStatus } from '../src/protocol.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXE = process.env['AIDEV_E2E_EXE'] ?? path.join(ROOT, 'release', 'win-unpacked', 'aidev-spike-s1.exe');

/** Hàm truyền vào evaluate() chạy trong renderer → không dùng được biến/hàm của file test; truy cập trực tiếp. */
type SpikeWindow = { aidevSpike: SpikeApi };

test('bản đóng gói: cửa sổ, preload, engine utilityProcess, binary SDK', async () => {
  expect(fs.existsSync(EXE), `thiếu ${EXE} — chạy pack:dir:e2e trước`).toBe(true);
  const logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-s8-'));
  const t0 = Date.now();
  const app = await electron.launch({
    executablePath: EXE,
    env: { ...process.env, AIDEV_SPIKE_LOG: path.join(logDir, 's1-spike.log'), AIDEV_SPIKE_MODE: 'smoke' },
  });
  try {
    const win = await app.firstWindow();
    const tWindow = Date.now() - t0;
    await expect(win).toHaveTitle('aidev spike S1');

    // Preload: API tối thiểu qua contextBridge.
    expect(await win.evaluate(() => (window as unknown as SpikeWindow).aidevSpike.ping())).toBe('pong');

    // Hardening (01 §6.4): renderer không có Node.
    expect(await win.evaluate(() => typeof (globalThis as { require?: unknown }).require)).toBe('undefined');
    expect(await win.evaluate(() => typeof (globalThis as { process?: unknown }).process)).toBe('undefined');

    // Engine trả kết quả qua MessagePort; binary CLI nằm trong app.asar.unpacked chạy được.
    await expect.poll(async () => (await win.evaluate(() => (window as unknown as SpikeWindow).aidevSpike.status())).done, { timeout: 60_000 }).toBe(true);
    const s: SpikeStatus = await win.evaluate(() => (window as unknown as SpikeWindow).aidevSpike.status());
    expect(s.engineReady).toBe(true);
    expect(s.binaries.map((b) => b.name).sort()).toEqual(['claude', 'codex']);
    for (const b of s.binaries) {
      expect(b.ok, `${b.name}: ${b.version}`).toBe(true);
      expect(b.path).toContain(`app.asar.unpacked`);
    }
    expect(await app.evaluate(({ app: a }) => a.isPackaged)).toBe(true);

    const tDone = Date.now() - t0;
    test.info().annotations.push({
      type: 'timing',
      description: `launch→firstWindow ${tWindow} ms; engine startup ${s.engineStartupMs} ms; launch→engine done ${tDone} ms`,
    });
    console.log(`[s8] launch→firstWindow ${tWindow} ms, engineStartup ${s.engineStartupMs} ms, launch→done ${tDone} ms`);
  } finally {
    await app.close();
  }
});
