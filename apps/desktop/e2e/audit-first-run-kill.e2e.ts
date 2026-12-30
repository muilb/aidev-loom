/// <reference lib="dom" />
// T-16-47 trên bản đóng gói E2E: lần chạy đầu trên thư mục dữ liệu trống, app bị tắt ép cả cây tiến trình ngay khi tệp
// khoá audit vừa có trên đĩa. Mở lại → khoá audit vẫn đọc được và thêm được project, không phải "Tạo khoá mới" (AC-13-11).
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { EXE, call, cleanupTmp, open, repoWithRemote, tmp } from './packaged.ts';

type AuditState = { status: string; activeKeyId?: string; keyCount: number };

test.describe.configure({ timeout: 180_000 });
test.afterAll(cleanupTmp);

const alive = (pid: number): boolean => { try { return process.kill(pid, 0); } catch { return false; } };

/**
 * Mở exe như người dùng (không qua Playwright), chờ có `file` rồi tắt ép cả cây tiến trình, chờ tới khi mọi tiến trình trong cây
 * đã chết. `taskkill /T` lấy danh sách cây trước khi tắt và ghi PID của từng tiến trình, kể cả tiến trình con vừa tự thoát (khi đó
 * nó trả mã lỗi dù cây đã tắt), nên danh sách lấy từ đó: hỏi riêng một lần trước thì chậm gần một giây, không còn là tắt ngay.
 */
async function killWhenWritten(home: string, file: string): Promise<void> {
  const child: ChildProcess = spawn(EXE, [], { env: { ...process.env, AIDEV_HOME: home }, stdio: 'ignore' });
  const root = child.pid ?? 0;
  await expect.poll(() => fs.existsSync(file), { timeout: 60_000, intervals: [20] }).toBe(true);
  expect(alive(root), 'app tự thoát trước khi bị tắt ép').toBe(true);
  // latin1: chữ theo ngôn ngữ của Windows, chỉ cần đọc `PID <số>`. Dòng của tiến trình gốc ghi cả PID cha, là chính test này.
  const kill = spawnSync('taskkill', ['/pid', String(root), '/T', '/F'], { encoding: 'latin1' });
  const named = [...`${kill.stdout}${kill.stderr}`.matchAll(/PID (\d+)/g)].map((m) => Number(m[1]));
  const tree = [...new Set([root, ...named])].filter((pid) => pid !== process.pid);
  expect(tree.length, `taskkill trả ${kill.status}, không thấy tiến trình con nào trong cây`).toBeGreaterThan(1);
  await expect.poll(() => tree.filter(alive), { message: `taskkill trả ${kill.status}, còn tiến trình chưa chết`, timeout: 60_000 }).toEqual([]);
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
