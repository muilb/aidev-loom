// Thư mục tạm cho test có đụng tới đĩa, tự xoá sau từng test.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach } from 'vitest';

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

/** Đường dẫn chưa tồn tại, nằm trong một thư mục tạm riêng. */
export function tempPath(name = 'tram'): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-station-'));
  made.push(root);
  return path.join(root, name);
}

/** Cho mọi tài khoản trên máy đọc, bằng công cụ thật của hệ điều hành. `S-1-1-0` là nhóm Everyone. */
export function openToEveryone(target: string): void {
  if (process.platform === 'win32') execFileSync('icacls.exe', [target, '/grant', '*S-1-1-0:R'], { stdio: 'ignore' });
  else fs.chmodSync(target, fs.statSync(target).mode | 0o044);
}
