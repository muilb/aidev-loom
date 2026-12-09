// Chuẩn hoá đường dẫn Windows (NFR-08, F10 R10): tên 8.3, junction, symlink, `\\?\`, khoảng trắng, Unicode. Spike S6.
import fs from 'node:fs';
import path from 'node:path';

/** Bỏ tiền tố long path: `\\?\C:\x` → `C:\x`, `\\?\UNC\srv\share` → `\\srv\share`. */
export function stripLongPrefix(p: string): string {
  if (/^\\\\\?\\UNC\\/i.test(p)) return `\\\\${p.slice(8)}`;
  if (/^\\\\\?\\[a-zA-Z]:/.test(p)) return p.slice(4);
  return p;
}

/**
 * Đường dẫn chuẩn để so sánh / làm khoá: tuyệt đối, đã theo symlink + junction, tên 8.3 → tên dài, đúng hoa thường
 * như trên đĩa (`fs.realpathSync.native` = `GetFinalPathNameByHandleW`). Phần đuôi chưa tồn tại được nối lại
 * sau khi resolve tổ tiên gần nhất có tồn tại (`path.resolve` đã bỏ `..`, nên không thoát ra ngoài được).
 *
 * Lưu ý: `fs.realpathSync` (bản JS) **không** đổi tên 8.3 thành tên dài — luôn dùng `.native`.
 */
export function canonicalPath(input: string): string {
  const abs = path.win32.resolve(stripLongPrefix(input));
  const tail: string[] = [];
  let cur = abs;
  for (;;) {
    try {
      const real = stripLongPrefix(fs.realpathSync.native(cur));
      return tail.length === 0 ? real : path.win32.join(real, ...tail.reverse());
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      const parent = path.win32.dirname(cur);
      if ((code !== 'ENOENT' && code !== 'ENOTDIR') || parent === cur) return abs;
      tail.push(path.win32.basename(cur));
      cur = parent;
    }
  }
}

/** So sánh không phân biệt hoa thường (NTFS mặc định) sau khi chuẩn hoá. */
export function pathKey(input: string): string {
  return canonicalPath(input).toLowerCase();
}

/** `child` nằm trong (hoặc bằng) `parent`, sau khi chuẩn hoá cả hai. */
export function isInside(parent: string, child: string): boolean {
  const p = pathKey(parent);
  const c = pathKey(child);
  return c === p || c.startsWith(p.endsWith('\\') ? p : `${p}\\`);
}
