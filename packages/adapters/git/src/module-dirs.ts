// Gitdir của submodule: tìm ở đâu dưới `modules/`, và file `.git` của một submodule trỏ tới đâu (02 §6.4, F10 R2b). Một chỗ
// duy nhất cho config guard, `cleanTree` và phép kiểm trước commit: gitdir không có trong danh sách này thì chưa được so
// cấu hình, nên bên gọi phải từ chối chứ không bỏ qua. Chỉ đọc bằng fs, không chạy git.
import fs from 'node:fs';
import path from 'node:path';
import { WorkspaceError } from './git.ts';

/** Trần để không duyệt mãi; vượt → lỗi, không cắt bớt danh sách. */
const LIMITS = { depth: 64, dirs: 10_000 };
/** Trần độ dài file trỏ (`.git`, `commondir`, `gitdir`). */
const MAX_POINTER = 4096;

/** Không liệt kê được hết gitdir dưới `modules/` (quá trần, hay không đọc được). */
export class ModuleDirsError extends WorkspaceError {
  readonly path: string;
  constructor(at: string, why: string) {
    super('dirty_tree', `Không liệt kê được gitdir của submodule: ${at}: ${why}`);
    this.name = 'ModuleDirsError';
    this.path = at;
  }
}

export interface ModuleGitDir {
  path: string;
  /** Gitdir chứa trực tiếp nó (qua `modules/`); gitdir ngoài cùng → thư mục cha của `modules/` đã duyệt. */
  parent: string;
}

/** `lstat`; không có → null; lỗi khác → `ModuleDirsError`. */
function stat(p: string): fs.Stats | null {
  try {
    return fs.lstatSync(p, { throwIfNoEntry: false }) ?? null;
  } catch (e) {
    throw new ModuleDirsError(p, (e as NodeJS.ErrnoException).code ?? String(e));
  }
}

/** Git chỉ nhận thư mục có `HEAD` (file hay link) là gitdir; thư mục tên `HEAD` là một phần tên submodule. */
export function isGitDir(dir: string): boolean {
  const head = stat(path.join(dir, 'HEAD'));
  return head !== null && !head.isDirectory();
}

/**
 * Mọi gitdir dưới `modulesDir` (`<gitdir>/modules`), ngoài trước trong sau. Tên submodule có thể có `/`, nên thư mục chưa
 * phải gitdir thì đi vào mọi thư mục con, không loại tên nào; trong một gitdir chỉ `modules/` của nó chứa gitdir khác.
 * Không đi qua link: gitdir chỉ tới được qua link thì không có trong danh sách.
 */
export function listGitDirs(modulesDir: string, limits: Readonly<typeof LIMITS> = LIMITS): ModuleGitDir[] {
  const found: ModuleGitDir[] = [];
  let visited = 0;
  const walk = (dir: string, parent: string, depth: number): void => {
    if (depth > limits.depth) throw new ModuleDirsError(dir, `quá ${limits.depth} cấp thư mục`);
    if (++visited > limits.dirs) throw new ModuleDirsError(dir, `quá ${limits.dirs} thư mục`);
    let ents: fs.Dirent[];
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      throw new ModuleDirsError(dir, (e as NodeJS.ErrnoException).code ?? String(e));
    }
    for (const e of ents) {
      const sub = path.join(dir, e.name);
      if (!e.isDirectory()) continue;
      if (!isGitDir(sub)) {
        walk(sub, parent, depth + 1);
        continue;
      }
      found.push({ path: sub, parent });
      const inner = path.join(sub, 'modules');
      if (stat(inner)?.isDirectory()) walk(inner, sub, depth + 2);
    }
  };
  const top = path.normalize(modulesDir);
  if (stat(top)?.isDirectory()) walk(top, path.dirname(top), 0);
  return found;
}

/** Gitdir dưới nhiều thư mục `modules/` (có thể lồng nhau), mỗi gitdir một lần. */
export const gitDirsUnder = (modulesDirs: readonly string[]): string[] => [...new Set(modulesDirs.flatMap((d) => listGitDirs(d).map((g) => g.path)))];

export function realDir(p: string): string | null {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return null;
  }
}

/**
 * Đường dẫn thật mà git hiểu từ `target` ghi trong file trỏ, tương đối theo `base`. Để hệ điều hành đi từng đoạn: gộp `..`
 * trước (`path.resolve`) cho kết quả khác khi có link ở giữa.
 */
export const resolvePointer = (base: string, target: string): string | null => realDir(path.isAbsolute(target) ? target : `${base}${path.sep}${target}`);

/**
 * Đích của file trỏ `<prefix><đường dẫn>`, đọc như git: cả file là đường dẫn, chỉ bỏ các ký tự xuống dòng ở cuối. Không
 * phải file thường (kể cả link), quá dài hay đích không có → null.
 */
export function readPointer(file: string, base: string, prefix = ''): string | null {
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!st?.isFile() || st.size > MAX_POINTER) return null;
  const text = fs.readFileSync(file, 'utf8').replace(/[\r\n]+$/, '');
  if (!text.startsWith(prefix) || text === prefix) return null;
  return resolvePointer(base, text.slice(prefix.length));
}

/** Gitdir (đã realpath) mà file `.git` của `dir` trỏ tới; `.git` là thư mục, link hay không đọc được → null. */
export const gitfileTarget = (dir: string): string | null => readPointer(path.join(dir, '.git'), dir, 'gitdir: ');
