import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Thư mục tạm có khoảng trắng + Unicode (và có thể là đường dẫn 8.3 nếu TEMP của máy là 8.3).
 * Trả về đường dẫn file DB bên trong (thư mục cha chưa tồn tại — openDb phải tự tạo).
 */
export function tempDbPath(name = 'aidev store.db'): { file: string; dir: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev store '));
  const file = path.join(dir, 'dữ liệu thử ü 日本', name);
  return { file, dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
