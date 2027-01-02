// Ghi file do người dùng soạn vào một thư mục trên ổ máy (F05 R8). File mới chỉ tạo mới; file tạm đứng cạnh file đích, xong cả nhóm mới
// đổi tên; hỏng giữa chừng thì trả lại như cũ. Mọi thư mục con phải là thư mục thật.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { WriteClash } from '@aidev/service-workflow-library';
import { badSegment } from './prompt-files.ts';

/** Đường dẫn không ghi được vì không nằm hẳn trong thư mục, hoặc thư mục không ở ổ máy. Câu lỗi không có đường dẫn. */
export class UnsafePathError extends Error {}

const isLocal = (dir: string): boolean => (process.platform === 'win32' ? /^[a-z]:[\\/]/i.test(dir) : path.posix.isAbsolute(dir) && !dir.startsWith('//'));

/** Đường dẫn thật của `dir`: tuyệt đối, ở ổ máy, là thư mục. Khác đi hay chưa có → `UnsafePathError`. */
export function localDir(dir: string): string {
  if (!isLocal(dir)) throw new UnsafePathError('Cần đường dẫn đầy đủ tới thư mục trên ổ máy');
  if (!fs.existsSync(dir)) throw new UnsafePathError('Không có thư mục này');
  const real = fs.realpathSync.native(dir);
  if (!isLocal(real) || !fs.statSync(real).isDirectory()) throw new UnsafePathError('Không phải thư mục trên ổ máy');
  return real;
}

const statOf = (file: string) => fs.lstatSync(file, { throwIfNoEntry: false });

/** File `rel` dưới `root` (đã qua `localDir`). `create`: tạo các thư mục con còn thiếu. */
export function pathInside(root: string, rel: string, create = false): string {
  const parts = rel.split('/');
  if (parts.some(badSegment)) throw new UnsafePathError('Tên file không dùng được');
  let dir = root;
  for (const part of parts.slice(0, -1)) {
    dir = path.join(dir, part);
    if (create && !statOf(dir)) fs.mkdirSync(dir);
    const s = statOf(dir);
    if (s && !s.isDirectory()) throw new UnsafePathError('Thư mục con không phải thư mục thật');
  }
  const file = path.join(root, ...parts);
  // Tên ngắn 8.3 của Windows trỏ được tới file tên khác, kể cả file workflow: tên thật trên đĩa phải là tên được yêu cầu.
  const there = [file, dir].find((p) => statOf(p)?.isSymbolicLink() === false);
  if (there && fs.realpathSync.native(there).toLowerCase() !== there.toLowerCase()) throw new UnsafePathError('Tên file khác tên thật trên đĩa');
  return file;
}

export interface FileWrite {
  /** So với thư mục gốc, dấu `/`. */
  path: string;
  data: Buffer;
  /** File đang có là bản mà người dùng vừa sửa: được thay. */
  replace: boolean;
  /** Chữ của bản đang sửa: file trên đĩa không còn đúng chữ này thì không ghi. */
  opened?: string | undefined;
}

export interface WriteOptions {
  /** File đã có mà giống hệt cũng tính là đã có. */
  fresh?: boolean;
  /** Đã có một file trong này thì không ghi gì (`exists`). */
  avoid?: readonly string[];
}

/** Tạo `dest` từ `tmp`, không bao giờ đè; ổ không có hard link thì chép. */
function placeNew(tmp: string, dest: string): void {
  try {
    fs.linkSync(tmp, dest);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') throw err;
    fs.copyFileSync(tmp, dest, fs.constants.COPYFILE_EXCL);
  }
}

const quiet = (fn: () => void): void => {
  try {
    fn();
  } catch {
    // Dọn dẹp: lỗi chính đã được ném ở chỗ gọi.
  }
};

/**
 * Ghi theo thứ tự của `items`. File đã có, khác nội dung và không được thay (`exists`), hay khác `opened` (`changed`) → trả tên file đó, không ghi gì;
 * giống hệt thì bỏ qua.
 */
export function writeFiles(root: string, items: readonly FileWrite[], { fresh = false, avoid = [] }: WriteOptions = {}): WriteClash | null {
  const there = avoid.find((p) => statOf(pathInside(root, p)));
  if (there !== undefined) return { exists: there };
  const todo: (FileWrite & { dest: string; old: Buffer | null })[] = [];
  for (const item of items) {
    const dest = pathInside(root, item.path);
    const s = statOf(dest);
    if (s && (fresh || !s.isFile())) return { exists: item.path };
    const old = s ? fs.readFileSync(dest) : null;
    if (old?.equals(item.data)) continue;
    if (old && !item.replace) return { exists: item.path };
    if (item.opened !== undefined && old?.toString('utf8') !== item.opened) return { changed: item.path };
    todo.push({ ...item, dest, old });
  }
  const temps: string[] = [];
  const undo: (() => void)[] = [];
  try {
    const staged = todo.map((item) => {
      const tmp = `${pathInside(root, item.path, true)}.${randomBytes(6).toString('hex')}.tmp`;
      fs.writeFileSync(tmp, item.data, { flag: 'wx' });
      temps.push(tmp);
      return { ...item, tmp };
    });
    for (const { path: name, dest, old, tmp } of staged) {
      try {
        if (old) fs.renameSync(tmp, dest);
        else placeNew(tmp, dest);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
        undo.reverse().forEach(quiet);
        return { exists: name };
      }
      undo.push(() => (old ? fs.writeFileSync(dest, old) : fs.unlinkSync(dest)));
    }
    return null;
  } catch (err) {
    undo.reverse().forEach(quiet);
    throw err;
  } finally {
    for (const tmp of temps) quiet(() => fs.rmSync(tmp, { force: true }));
  }
}

/** Xoá file thường `rel`; không có → thôi. */
export function removeFile(root: string, rel: string): void {
  const file = pathInside(root, rel);
  const s = statOf(file);
  if (s && !s.isFile()) throw new UnsafePathError('Không phải file thường');
  if (s) fs.unlinkSync(file);
}
