/// <reference lib="dom" />
// AC-13-09 (phần desktop, T-16-12): máy không có safeStorage (giả lập bằng `AIDEV_E2E_NO_SAFE_STORAGE=1`, chỉ bản E2E)
// → không tạo tệp khoá (không bao giờ lưu khoá rõ), engine và `audit.state()` cùng báo `no_safe_storage` (AuditKeyStatus),
// không xoay / tạo khoá được.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect, test } from '@playwright/test';
import type { ElectronApplication } from '@playwright/test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXE = process.env['AIDEV_E2E_EXE'] ?? path.join(ROOT, 'release', 'e2e', 'win-unpacked', 'aidev.exe');

type AuditBridge = {
  state(): Promise<{ status: string; keyCount: number }>;
  rotateKey(): Promise<unknown>;
  resetKey(reason: string): Promise<unknown>;
};
type HookGlobal = { __aidevE2E: { engineReady(): Promise<{ audit: string }> } };

let app: ElectronApplication;
let home: string;

test.beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev e2e nss '));
  app = await electron.launch({ executablePath: EXE, env: { ...process.env, AIDEV_HOME: home, AIDEV_E2E_NO_SAFE_STORAGE: '1' } });
});

test.afterAll(async () => {
  await app?.close();
});

test('AC-13-09: không có safeStorage → no_safe_storage (main lẫn engine), không có tệp khoá trên đĩa', async () => {
  const win = await app.firstWindow();
  const ready = await app.evaluate(() => (globalThis as unknown as HookGlobal).__aidevE2E.engineReady());
  expect(ready.audit).toBe('no_safe_storage');
  expect(await win.evaluate(() => (window as unknown as { aidev: { audit: AuditBridge } }).aidev.audit.state()))
    .toEqual({ status: 'no_safe_storage', keyCount: 0 });
  const codes = await win.evaluate(async () => {
    const a = (window as unknown as { aidev: { audit: AuditBridge } }).aidev.audit;
    const code = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e as { error?: { code?: string } }).error?.code);
    return [await code(a.rotateKey()), await code(a.resetKey('Máy không có safeStorage'))];
  });
  expect(codes).toEqual(['conflict', 'conflict']);
  expect(fs.existsSync(path.join(home, 'audit-keys.json'))).toBe(false);
});
