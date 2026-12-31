// Thư mục tạm cho test có đụng tới đĩa, tự xoá sau từng test.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach } from 'vitest';

const made: string[] = [];
// Windows còn giữ file vừa đóng một lúc (quét virus, WAL của SQLite), và lệnh git đang chạy dở giữ thư mục nó đứng, nên lần xoá đầu có
// thể báo bận. Dùng bản bất đồng bộ: `rmSync` không thử lại khi chính thư mục báo EBUSY, và nó chặn luôn việc nhận tin git đã thoát.
afterEach(async () => {
  for (const dir of made.splice(0)) await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}, 60_000);

/** Đường dẫn chưa tồn tại, nằm trong một thư mục tạm riêng. */
export function tempPath(name = 'tram'): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-station-'));
  made.push(root);
  return path.join(root, name);
}

/** Tên ngắn 8.3 của Windows, dạng `C:\PROGRA~1`. Ổ đĩa tắt tên ngắn thì trả đúng đường dẫn cũ. */
export function shortName(target: string): string {
  const script = '(New-Object -ComObject Scripting.FileSystemObject).GetFolder($env:TARGET).ShortPath';
  return execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8', env: { ...process.env, TARGET: target } }).trim();
}

/** Cho mọi tài khoản trên máy đọc, bằng công cụ thật của hệ điều hành. `S-1-1-0` là nhóm Everyone. */
export function openToEveryone(target: string): void {
  if (process.platform === 'win32') execFileSync('icacls.exe', [target, '/grant', '*S-1-1-0:R'], { stdio: 'ignore' });
  else fs.chmodSync(target, fs.statSync(target).mode | 0o044);
}
