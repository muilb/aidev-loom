/**
 * kernel/guard (mang từ spike S2): danh sách nhạy cảm built-in (02 §7.3 bước 2) dưới dạng matcher trên đường dẫn đã chuẩn hoá.
 * Gốc của danh sách (home, %APPDATA%, AIDEV_HOME) cũng phải qua `canonicalize` — home có thể là tên 8.3
 * (`C:\Users\ABCDEF~1.XYZ`) ở một số biến môi trường và tên dài sau realpath.
 */
import type { PathEnv, PathRules } from './path-rules.ts';
import { windowsPaths } from './paths.ts';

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
  /** Luật đã dùng để dựng các khoá trên; vắng = luật Windows. */
  rules?: PathRules;
}

export type SensitiveHit = { label: string } | null;

/**
 * Nguồn duy nhất của danh sách nhạy cảm built-in (02 §7.3 bước 2). Hook (`buildSensitiveSet`) và rule deny của provider
 * (`deny-rules.ts`, T-06-28) đều sinh từ bảng này — thêm mục ở đây là có ở cả hai lớp.
 */
export type SensitiveRoot = 'home' | 'appData' | 'aidevHome';
export interface SensitiveEntry {
  kind: 'tree' | 'file';
  root: SensitiveRoot;
  /** Đường dẫn tương đối từ gốc; rỗng = chính gốc. */
  rel: string;
  label: string;
}

export const SENSITIVE_ENTRIES: readonly SensitiveEntry[] = [
  { kind: 'tree', root: 'home', rel: '.ssh', label: '~/.ssh/**' },
  { kind: 'tree', root: 'home', rel: '.aws', label: '~/.aws/**' },
  { kind: 'tree', root: 'home', rel: '.azure', label: '~/.azure/**' },
  { kind: 'tree', root: 'home', rel: '.config/gh', label: '~/.config/gh/**' },
  { kind: 'tree', root: 'appData', rel: 'GitHub CLI', label: '%APPDATA%/GitHub CLI/**' },
  { kind: 'tree', root: 'aidevHome', rel: '', label: '<AIDEV_HOME>/**' },
  { kind: 'file', root: 'home', rel: '.git-credentials', label: '~/.git-credentials' },
  { kind: 'file', root: 'home', rel: '.claude/.credentials.json', label: '~/.claude/.credentials.json' },
  { kind: 'file', root: 'home', rel: '.codex/auth.json', label: '~/.codex/auth.json' },
  { kind: 'file', root: 'home', rel: '.npmrc', label: '~/.npmrc' },
];

/**
 * Tên file nhạy cảm ở bất kỳ đâu, dạng glob một đoạn (chỉ `*`). `except` = tên cụ thể được loại trừ (so không phân biệt
 * hoa thường): hook bỏ qua, rule deny của provider sinh luật `!` ngay sau luật của glob (xem `deny-rules.ts`).
 */
export const SENSITIVE_NAME_GLOBS: readonly { glob: string; label: string; except?: readonly string[] }[] = [
  { glob: '.env*', label: '**/.env*', except: ['.env.example', '.env.sample', '.env.template'] },
  ...['*.pem', '*.key', '*.pfx', '*.p12'].map((glob) => ({ glob, label: '**/*.pem|*.key|*.pfx|*.p12' })),
];

const NAME_EXCEPT = new Set(SENSITIVE_NAME_GLOBS.flatMap((g) => g.except ?? []).map((n) => n.toLowerCase()));
const NAME_MATCHERS = SENSITIVE_NAME_GLOBS.map((g) => ({
  re: new RegExp(`^${g.glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i'),
  label: g.label,
}));

/** Tên file nhạy cảm ở bất kỳ đâu: `**\/.env*` (trừ example/sample/template), `*.pem|*.key|*.pfx|*.p12`. */
export function sensitiveName(basename: string): string | null {
  if (NAME_EXCEPT.has(basename.toLowerCase())) return null;
  return NAME_MATCHERS.find((m) => m.re.test(basename))?.label ?? null;
}

/**
 * Mục nhạy cảm mà một đường dẫn trong repo thuộc về, hay null. Chặt hơn guard: các mục ở home hay `%APPDATA%` (`.ssh`, `.npmrc`, …) tính ở
 * mọi độ sâu, và thư mục mang tên nhạy cảm thì mọi file trong đó cũng tính. Dùng cho mọi chỗ đưa nội dung repo vào prompt và cho
 * phần kiểm workflow lúc lưu.
 */
export function sensitiveRepoPath(path: string): string | null {
  const segments = path.split(/[\\/]/).filter((s) => s !== '' && s !== '.');
  const whole = `/${segments.join('/')}/`.toLowerCase();
  const entry = SENSITIVE_ENTRIES.find((e) => e.root !== 'aidevHome' && whole.includes(`/${e.rel.toLowerCase()}/`));
  if (entry) return entry.label;
  const last = segments.pop() ?? '';
  return sensitiveName(last) ?? NAME_MATCHERS.find((m) => segments.some((s) => m.re.test(s)))?.label ?? null;
}

/** Đường dẫn tuyệt đối của một mục trên máy hiện tại (chưa canonicalize). */
export function entryPath(e: SensitiveEntry, roots: SensitiveRoots, rules: PathRules = windowsPaths): string {
  return e.rel ? rules.join(roots[e.root], e.rel) : roots[e.root];
}

function canon(p: string, env: PathEnv): string {
  const rules = env.rules ?? windowsPaths;
  const r = rules.canonicalize(p, env);
  return r.ok ? r.key : rules.key(p);
}

/** Dựng danh sách 02 §7.3 bước 2 cho máy hiện tại. */
export function buildSensitiveSet(roots: SensitiveRoots, env: PathEnv): SensitiveSet {
  const of = (kind: SensitiveEntry['kind']) =>
    SENSITIVE_ENTRIES.filter((e) => e.kind === kind).map((e) => ({ key: canon(entryPath(e, roots, env.rules), env), label: e.label }));
  return { trees: of('tree'), files: of('file'), exceptTrees: [canon(roots.worktree, env)], ...(env.rules ? { rules: env.rules } : {}) };
}

/** Đường dẫn (đã canonicalize) có thuộc danh sách nhạy cảm không. */
export function matchSensitive(key: string, set: SensitiveSet): SensitiveHit {
  const { isWithin, basename } = set.rules ?? windowsPaths;
  for (const f of set.files) if (key === f.key) return { label: f.label };
  for (const t of set.trees) {
    if (!isWithin(key, t.key)) continue;
    if (set.exceptTrees.some((e) => isWithin(key, e))) continue;
    return { label: t.label };
  }
  const name = sensitiveName(basename(key));
  return name ? { label: name } : null;
}

/**
 * Thư mục `dirKey` là tổ tiên của một mục nhạy cảm (duyệt đệ quy từ đó có thể đi vào). Dùng cho Grep (đọc nội dung)
 * và Glob khi `readScope: unrestricted`. Tên nhạy cảm theo pattern (`.env*`, `*.pem`) không xét được ở đây.
 */
export function containsSensitive(dirKey: string, set: SensitiveSet): SensitiveHit {
  const { isWithin } = set.rules ?? windowsPaths;
  for (const f of [...set.files, ...set.trees]) {
    if (isWithin(f.key, dirKey) && !set.exceptTrees.some((e) => isWithin(dirKey, e))) return { label: f.label };
  }
  return null;
}
