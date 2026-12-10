/**
 * kernel/guard (mang từ spike S2): danh sách nhạy cảm built-in (02 §7.3 bước 2) dưới dạng matcher trên đường dẫn đã chuẩn hoá.
 * Gốc của danh sách (home, %APPDATA%, AIDEV_HOME) cũng phải qua `canonicalize` — home có thể là tên 8.3
 * (`C:\Users\ABCDEF~1.XYZ`) ở một số biến môi trường và tên dài sau realpath.
 */
import nodePath from 'node:path';
import { canonicalize, isWithin, pathKey, type PathEnv } from './paths.ts';

const win = nodePath.win32;

export interface SensitiveRoots {
  home: string;
  appData: string;
  aidevHome: string;
  /** Worktree của chính session — ngoại lệ của `<AIDEV_HOME>/**`. */
  worktree: string;
}

export interface SensitiveSet {
  trees: { key: string; label: string }[];
  files: { key: string; label: string }[];
  exceptTrees: string[];
}

export type SensitiveHit = { label: string } | null;

const ENV_EXCEPT = /^\.env\.(example|sample|template)$/i;
const KEY_EXT = /\.(pem|key|pfx|p12)$/i;

/** Tên file nhạy cảm ở bất kỳ đâu: `**\/.env*` (trừ example/sample/template), `*.pem|*.key|*.pfx|*.p12`. */
export function sensitiveName(basename: string): string | null {
  const b = basename.toLowerCase();
  if (b.startsWith('.env') && !ENV_EXCEPT.test(b)) return '**/.env*';
  if (KEY_EXT.test(b)) return '**/*.pem|*.key|*.pfx|*.p12';
  return null;
}

function canon(p: string, env: PathEnv): string {
  const r = canonicalize(p, env);
  return r.ok ? r.key : pathKey(p);
}

/** Dựng danh sách 02 §7.3 bước 2 cho máy hiện tại. */
export function buildSensitiveSet(roots: SensitiveRoots, env: PathEnv): SensitiveSet {
  const h = (rel: string): string => win.join(roots.home, rel);
  const tree = (p: string, label: string) => ({ key: canon(p, env), label });
  return {
    trees: [
      tree(h('.ssh'), '~/.ssh/**'),
      tree(h('.aws'), '~/.aws/**'),
      tree(h('.azure'), '~/.azure/**'),
      tree(h('.config/gh'), '~/.config/gh/**'),
      tree(win.join(roots.appData, 'GitHub CLI'), '%APPDATA%/GitHub CLI/**'),
      tree(roots.aidevHome, '<AIDEV_HOME>/**'),
    ],
    files: [
      tree(h('.git-credentials'), '~/.git-credentials'),
      tree(h('.claude/.credentials.json'), '~/.claude/.credentials.json'),
      tree(h('.codex/auth.json'), '~/.codex/auth.json'),
      tree(h('.npmrc'), '~/.npmrc'),
    ],
    exceptTrees: [canon(roots.worktree, env)],
  };
}

/** Đường dẫn (đã canonicalize) có thuộc danh sách nhạy cảm không. */
export function matchSensitive(key: string, set: SensitiveSet): SensitiveHit {
  for (const f of set.files) if (key === f.key) return { label: f.label };
  for (const t of set.trees) {
    if (!isWithin(key, t.key)) continue;
    if (set.exceptTrees.some((e) => isWithin(key, e))) continue;
    return { label: t.label };
  }
  const name = sensitiveName(win.basename(key));
  return name ? { label: name } : null;
}

/**
 * Thư mục `dirKey` là tổ tiên của một mục nhạy cảm (duyệt đệ quy từ đó có thể đi vào). Dùng cho Grep (đọc nội dung)
 * và Glob khi `readScope: unrestricted`. Tên nhạy cảm theo pattern (`.env*`, `*.pem`) không xét được ở đây.
 */
export function containsSensitive(dirKey: string, set: SensitiveSet): SensitiveHit {
  for (const f of [...set.files, ...set.trees]) {
    if (isWithin(f.key, dirKey) && !set.exceptTrees.some((e) => isWithin(dirKey, e))) return { label: f.label };
  }
  return null;
}
