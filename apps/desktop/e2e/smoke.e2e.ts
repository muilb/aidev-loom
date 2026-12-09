/// <reference lib="dom" />
// T-16-01 smoke (ADR-008): mở bản đóng gói E2E bằng Playwright `_electron`, cửa sổ hiện, renderer đã hardening
// (01 §6.4), engine utilityProcess trả `pong` qua MessagePort, claude.exe nằm trong app.asar.unpacked (ADR-001).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, test } from '@playwright/test';
import type { ElectronApplication } from '@playwright/test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const UNPACKED = path.join(ROOT, 'release', 'e2e', 'win-unpacked');
const EXE = process.env['AIDEV_E2E_EXE'] ?? path.join(UNPACKED, 'aidev.exe');

/** Móc main chỉ có ở bản E2E (`__AIDEV_E2E__`, src/main/e2e-hooks.ts). Hàm evaluate chạy trong main → truy cập trực tiếp. */
type HookGlobal = { __aidevE2E: { aidevHome: string; pingEngine(): Promise<{ pong: true; ms: number }> } };

let app: ElectronApplication;
let home: string;

test.beforeAll(async () => {
  expect(fs.existsSync(EXE), `thiếu ${EXE} — chạy pack:dir:e2e trước`).toBe(true);
  // AIDEV_HOME có khoảng trắng; os.tmpdir() trên Windows thường là đường dẫn 8.3.
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev e2e '));
  app = await electron.launch({ executablePath: EXE, env: { ...process.env, AIDEV_HOME: home } });
});

test.afterAll(async () => {
  await app?.close();
});

test('T-16-01: cửa sổ chính hiện, nạp renderer qua aidev://app', async () => {
  const win = await app.firstWindow();
  await expect(win).toHaveTitle('aidev');
  expect(win.url()).toBe('aidev://app/index.html');
  await expect(win.locator('#root')).toBeVisible();
  await expect
    .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.isVisible())))
    .toEqual([true]);
  expect(await app.evaluate(({ app: a }) => a.isPackaged)).toBe(true);
});

test('T-16-01: hardening 01 §6.4 — renderer không có Node, preload chưa phơi API, chặn window.open và mạng', async () => {
  const win = await app.firstWindow();
  expect(await win.evaluate(() => typeof (globalThis as { require?: unknown }).require)).toBe('undefined');
  expect(await win.evaluate(() => typeof (globalThis as { process?: unknown }).process)).toBe('undefined');
  // T-16-02 thêm window.aidev; ở T-16-01 preload rỗng.
  expect(await win.evaluate(() => typeof (window as { aidev?: unknown }).aidev)).toBe('undefined');
  expect(await win.evaluate(() => window.open('https://example.com') === null)).toBe(true);
  expect(await win.evaluate(() => fetch('https://example.com').then(() => 'ok', () => 'blocked'))).toBe('blocked');
  const prefs = await app.evaluate(({ BrowserWindow }) => {
    // `getLastWebPreferences` có lúc chạy nhưng chưa có trong electron.d.ts.
    type WithPrefs = { getLastWebPreferences(): Electron.WebPreferences | null };
    const wc = BrowserWindow.getAllWindows()[0]?.webContents as unknown as WithPrefs | undefined;
    const p = wc?.getLastWebPreferences();
    return { ci: p?.contextIsolation, sandbox: p?.sandbox, node: p?.nodeIntegration };
  });
  expect(prefs).toEqual({ ci: true, sandbox: true, node: false });
});

test('T-16-01: engine utilityProcess trả pong qua MessagePort, dùng AIDEV_HOME', async () => {
  const r = await app.evaluate(() => (globalThis as unknown as HookGlobal).__aidevE2E.pingEngine());
  expect(r.pong).toBe(true);
  expect(await app.evaluate(() => (globalThis as unknown as HookGlobal).__aidevE2E.aidevHome)).toBe(path.resolve(home));
  const logs = fs.readdirSync(path.join(home, 'logs'));
  expect(logs.some((f) => /^main-\d{8}\.log$/.test(f))).toBe(true);
  test.info().annotations.push({ type: 'timing', description: `ping ${r.ms} ms` });
});

test('T-16-01: ADR-001 — chỉ claude.exe trong app.asar.unpacked (Phase 1), chạy được', () => {
  const vendor = path.join(path.dirname(EXE), 'resources', 'app.asar.unpacked', 'out', 'vendor');
  expect(fs.readdirSync(vendor)).toEqual(['claude']);
  const version = execFileSync(path.join(vendor, 'claude', 'claude.exe'), ['--version'], { encoding: 'utf8', timeout: 60_000 });
  expect(version).toMatch(/\d+\.\d+\.\d+/);
});
