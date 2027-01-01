// Cổng `ChecksFilePort` (F08 R16, T-08-30): tạo `.aidev/checks.yaml` trong thư mục repo, chỉ khi chưa có. Đường dẫn cố định ở đây, bên
// gọi chỉ đưa chữ. Không xong ở bước nào thì xoá phần chính lần này vừa tạo, không đụng thứ có sẵn.
import fs from 'node:fs';
import path from 'node:path';
import { pathKey } from '@aidev/adapter-process';
import { CHECKS_DRAFT_PATH, configFileInUse } from '@aidev/contracts';
import type { ChecksFilePort } from '@aidev/service-project';

const codeOf = (e: unknown): unknown => (e as { code?: unknown } | null)?.code;
const quiet = (fn: () => void): void => {
  try {
    fn();
  } catch {
    // Dọn tiếp bước sau.
  }
};

/** Thư mục thật nằm đúng chỗ, không phải symlink hay junction. */
function isPlainDir(dir: string): boolean {
  const st = fs.lstatSync(dir, { throwIfNoEntry: false });
  return st?.isDirectory() === true && pathKey(fs.realpathSync.native(dir)) === pathKey(dir);
}

/** `true` = vừa tạo, `false` = đã có thứ gì đó ở tên này. */
function makeDir(dir: string): boolean {
  try {
    fs.mkdirSync(dir);
    return true;
  } catch (e) {
    if (codeOf(e) === 'EEXIST') return false;
    throw e;
  }
}

/** File vừa mở có đúng là file ở `file` không; đường dẫn bị đổi giữa chừng thì không. */
function isSameFile(fd: number, file: string): boolean {
  try {
    const [mine, there] = [fs.fstatSync(fd, { bigint: true }), fs.lstatSync(file, { bigint: true })];
    return there.ino === mine.ino && there.dev === mine.dev;
  } catch {
    return false;
  }
}

function writeNew(file: string, text: string): ReturnType<ChecksFilePort['create']> {
  let fd: number;
  try {
    // `wx`: chỉ tạo khi chưa có, kể cả khi tên đó là symlink hỏng.
    fd = fs.openSync(file, 'wx');
  } catch (e) {
    if (codeOf(e) === 'EEXIST') return 'exists';
    throw e;
  }
  let written = false;
  try {
    // Kiểm lại sau khi mở, trước khi ghi chữ nào: thư mục có thể vừa bị thay bằng một liên kết, kể cả thay rồi trả lại.
    if (!isPlainDir(path.dirname(file)) || !isSameFile(fd, file)) return 'unsafe_dir';
    fs.writeFileSync(fd, text, 'utf8');
    fs.fsyncSync(fd);
    written = true;
    return 'created';
  } finally {
    const mine = isSameFile(fd, file);
    quiet(() => fs.closeSync(fd));
    if (!written && mine) quiet(() => fs.unlinkSync(file));
  }
}

export function checksFilePort(): ChecksFilePort {
  const fileIn = (repo: string, file: string = CHECKS_DRAFT_PATH): string => path.join(repo, ...file.split('/'));
  const existing = (repo: string): string | null => configFileInUse(CHECKS_DRAFT_PATH, (p) => fs.lstatSync(fileIn(repo, p), { throwIfNoEntry: false }) !== undefined)?.path ?? null;
  return {
    existing,
    create(repo, text) {
      if (existing(repo) !== null) return 'exists';
      const file = fileIn(fs.realpathSync.native(repo));
      const dir = path.dirname(file);
      const made = makeDir(dir);
      let result: ReturnType<ChecksFilePort['create']> | undefined;
      try {
        result = isPlainDir(dir) ? writeNew(file, text) : 'unsafe_dir';
        return result;
      } finally {
        // `rmdir` chỉ xoá được thư mục rỗng, nên file ai đó vừa thêm vào vẫn còn.
        if (made && result !== 'created') quiet(() => fs.rmdirSync(dir));
      }
    },
  };
}
