// Trạng thái trên đĩa của thư mục một gitlink (submodule), đọc bằng fs, không chạy git (02 §6.4).
import fs from 'node:fs';
import path from 'node:path';

/** `lstat`; không có (kể cả khi một thư mục cha là file) → null; lỗi khác (quyền, I/O) → 'error'. */
export function entryAt(p: fs.PathLike): fs.Stats | null | 'error' {
  try {
    // Không ném khi không có: `cleanTree` hỏi tới hàng chục nghìn đường dẫn thường không có.
    return fs.lstatSync(p, { throwIfNoEntry: false }) ?? null;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    return code === 'ENOENT' || code === 'ENOTDIR' ? null : 'error';
  }
}

/**
 * - `initialized`: có `.git` (file, thư mục hay link), cần kiểm tiếp gitdir của nó.
 * - `empty`: chưa khởi tạo: không có trên đĩa, hoặc là thư mục rỗng.
 * - `unknown`: không có `.git` mà có nội dung. Git không nhìn vào thư mục này và `clean` không xoá gì ở đó.
 * - `unchecked`: không đọc được, hay tên không phải UTF-8 (giải mã mất byte, không tìm được trên đĩa) nên không biết có
 *   `.git` hay không.
 */
export function gitlinkState(root: string, rel: string): 'initialized' | 'empty' | 'unknown' | 'unchecked' {
  if (rel.includes('\uFFFD')) return 'unchecked';
  const sub = path.join(root, rel);
  const dotGit = entryAt(path.join(sub, '.git'));
  if (dotGit !== null) return dotGit === 'error' ? 'unchecked' : 'initialized';
  const st = entryAt(sub);
  if (st === null) return 'empty';
  try {
    return st !== 'error' && st.isDirectory() && fs.readdirSync(sub).length === 0 ? 'empty' : 'unknown';
  } catch {
    return 'unknown';
  }
}
