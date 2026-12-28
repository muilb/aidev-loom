/// <reference lib="dom" />
// T-16-47 trên bản đóng gói E2E: lần chạy đầu trên thư mục dữ liệu trống, app bị tắt ép cả cây tiến trình ngay khi tệp
// khoá audit vừa có trên đĩa. Mở lại → khoá audit vẫn đọc được và thêm được project, không phải "Tạo khoá mới" (AC-13-11).
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { EXE, call, cleanupTmp, open, repoWithRemote, tmp } from './packaged.ts';

type AuditState = { status: string; activeKeyId?: string; keyCount: number };

test.describe.configure({ timeout: 180_000 });
test.afterAll(cleanupTmp);

/** Mở exe như người dùng (không qua Playwright), chờ có `file` rồi tắt ép cả cây tiến trình. */
async function killWhenWritten(home: string, file: string): Promise<void> {
  const child: ChildProcess = spawn(EXE, [], { env: { ...process.env, AIDEV_HOME: home }, stdio: 'ignore' });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  await expect.poll(() => fs.existsSync(file), { timeout: 60_000, intervals: [20] }).toBe(true);
  execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  await exited;
}

test('AC-13-11: tắt ép ngay lần chạy đầu → mở lại vẫn dùng khoá audit cũ, thêm project được', async () => {
  test.skip(process.platform !== 'win32', 'khoá gốc của safeStorage chỉ nằm trong Local State trên Windows');
  const home = tmp('aidev e2e lan dau ');
  const keyFile = path.join(home, 'audit-keys.json');
  await killWhenWritten(home, keyFile);
  const { activeKeyId } = JSON.parse(fs.readFileSync(keyFile, 'utf8')) as { activeKeyId: string };

  const { app, win } = await open({ AIDEV_HOME: home });
  try {
    const state = await win.evaluate(() =>
      (window as unknown as { aidev: { audit: { state(): Promise<AuditState> } } }).aidev.audit.state());
    expect(state).toMatchObject({ status: 'ok', activeKeyId, keyCount: 1 });
    const { repo } = repoWithRemote('aidev e2e lan dau repo ', { 'README.md': '# repo\n' });
    await expect(call(win, 'project.register', { path: repo })).resolves.toMatchObject({ project: { id: expect.any(String) } });
  } finally {
    await app.close();
  }
});
