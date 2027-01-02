/**
 * kernel/guard — rule deny của provider (T-06-28, 02 §7.3 bước 2 lớp 1, ADR-002 lớp b): sinh `Read(…)` / `Edit(…)` từ
 * CÙNG bảng `SENSITIVE_ENTRIES` / `SENSITIVE_NAME_GLOBS` mà hook dùng. Lớp này là lớp phụ: hook vẫn là lớp chính, rule
 * chỉ thêm việc Claude Code tự loại file nhạy cảm khỏi lượt duyệt của Grep/Glob và tự dò `cat` / `Get-Content`.
 *
 * Cú pháp rule của Claude Code (gitignore): `//c/Users/u/.ssh/**` = đường dẫn tuyệt đối từ gốc file system (ổ đĩa viết
 * `/c/`, như spike S2 kịch bản C/C2), `~/…` = từ home, `**\/.env*` = tên ở mọi nơi. So khớp không phân biệt hoa thường.
 * Ngoại lệ:
 *  - tên cụ thể (`.env.example|.sample|.template`): luật `Read(!**\/.env.example)` đứng NGAY SAU `Read(**\/.env*)`. Claude
 *    Code chỉ cho `!` loại trừ luật dạng tương đối (`**\/…`), đứng trước nó, cùng một nguồn cấu hình — đủ cả ba ở đây
 *    (mọi rule đi chung `settings.permissions.deny` của SDK). Allow không bao giờ thắng deny nên phải dùng `!`;
 *  - `<AIDEV_HOME>/**` trừ worktree của session: `!` không loại trừ được luật `//…`, nên khi worktree nằm trong `<AIDEV_HOME>` engine
 *    liệt kê từng thư mục trên đường từ `<AIDEV_HOME>` xuống worktree và chặn mọi mục anh em (đọc lúc bắt đầu lượt; mục
 *    tạo sau đó chỉ còn hook chặn), có trần `AIDEV_SIBLING_CAP`.
 * Ký tự glob / ngoặc trong đường dẫn thật (`[`, `*`, `(`…) được thay bằng `?` (khớp một ký tự bất kỳ): rule rộng hơn
 * một chút, không bao giờ hẹp hơn. Đường dẫn UNC / không tuyệt đối → bỏ (hook vẫn chặn).
 */
import type { PathRules } from './path-rules.ts';
import { windowsPaths } from './paths.ts';
import { entryPath, SENSITIVE_ENTRIES, SENSITIVE_NAME_GLOBS, type SensitiveEntry, type SensitiveRoots } from './sensitive.ts';

/** Ký tự có nghĩa trong glob gitignore hoặc trong cú pháp `Tool(…)` của rule. */
const GLOB_CHARS = /[[\]*?!#{}()\\]/g;

export interface DenyRuleHost {
  /** `fs.realpathSync.native` hoặc giả lập; ném lỗi khi không tồn tại. */
  realpath(p: string): string;
  /** Vắng = luật Windows. */
  rules?: PathRules;
  /** Tên các mục trong thư mục; ném lỗi khi không đọc được. Vắng = không liệt kê (bỏ phần `<AIDEV_HOME>` khi chứa worktree). */
  listDir?(p: string): string[];
  /** Một dòng log khi bỏ qua một thư mục không đọc được (rule thiếu mục anh em ở tầng đó, hook vẫn chặn). */
  warn?(message: string): void;
}

/** `C:\a\b` → `//c/a/b`; `/a/b` → `//a/b`; không viết được thành rule (UNC, tương đối) → null. */
export function toRulePath(p: string, rules: PathRules = windowsPaths): string | null {
  const segs = rules.ruleSegments(p);
  return segs && `//${segs.map((s) => s.replace(GLOB_CHARS, '?')).join('/')}`;
}

const rulesOf = (host: DenyRuleHost): PathRules => host.rules ?? windowsPaths;
const unique = (xs: (string | null)[]): string[] => [...new Set(xs.filter((x): x is string => x !== null))];

function realOr(p: string, host: DenyRuleHost): string | null {
  try {
    return host.realpath(p);
  } catch {
    return null;
  }
}

/** Mọi dạng tuyệt đối của một đường dẫn: như cấu hình, theo gốc đã realpath (home 8.3 → tên dài), realpath của chính nó. */
function forms(e: SensitiveEntry, roots: SensitiveRoots, host: DenyRuleHost): string[] {
  const rules = rulesOf(host);
  const raw = entryPath(e, roots, rules);
  const realRoot = realOr(roots[e.root], host);
  const viaRoot = realRoot === null ? null : e.rel ? rules.join(realRoot, e.rel) : realRoot;
  return unique([raw, viaRoot, realOr(raw, host)].map((p) => (p === null ? null : toRulePath(p, rules))));
}

const both = (pattern: string): string[] => [`Read(${pattern})`, `Edit(${pattern})`];
const treeRules = (rp: string): string[] => [...both(rp), ...both(`${rp}/**`)];

/**
 * Trần số mục anh em trong `<AIDEV_HOME>` có rule (mỗi mục 4 rule). SDK đưa `settings` cho tiến trình `claude` qua dòng
 * lệnh (`--settings <json>`), Windows giới hạn khoảng 32 767 ký tự: 40 mục ≈ 160 rule ≈ 10 000 ký tự. Lớp này là lớp phụ
 * nên tầng vượt trần (thường là thư mục chứa worktree của các session khác) bỏ hẳn, để hook chặn.
 */
export const AIDEV_SIBLING_CAP = 40;

interface SiblingLevel {
  depth: number;
  dir: string;
  paths: string[];
}

/** Mục anh em trên đường `<AIDEV_HOME>` → `target`, theo từng tầng: mọi thứ trong tầng trừ bước đi tới một mục của `open`. */
function aidevSiblings(aidevHome: string, target: string, open: readonly string[], host: DenyRuleHost): SiblingLevel[] {
  if (!host.listDir) return [];
  const rules = rulesOf(host);
  const rel = rules.steps(aidevHome, target);
  const out: SiblingLevel[] = [];
  let dir = aidevHome;
  for (const [depth, step] of rel.entries()) {
    let names: string[];
    try {
      names = host.listDir(dir);
    } catch (err) {
      host.warn?.(`deny rules: không đọc được thư mục ${dir} (${err instanceof Error ? err.message : String(err)}), bỏ qua tầng này`);
      names = [];
    }
    out.push({ depth, dir, paths: names.map((n) => rules.join(dir, n)).filter((p) => !open.some((o) => rules.isWithin(o, p))) });
    dir = rules.join(dir, step);
  }
  return out;
}

/** Lấy tầng nông trước (file cố định của `<AIDEV_HOME>`: db, khoá, log…); tầng nào làm vượt trần thì bỏ cả tầng + log. */
function capLevels(levels: SiblingLevel[], host: DenyRuleHost): string[] {
  const kept = new Set<string>();
  for (const lv of [...levels].sort((a, b) => a.depth - b.depth)) {
    const fresh = unique(lv.paths.map((p) => toRulePath(p, rulesOf(host)))).filter((rp) => !kept.has(rp));
    if (kept.size + fresh.length > AIDEV_SIBLING_CAP) {
      host.warn?.(`deny rules: ${lv.dir} có ${fresh.length} mục, vượt trần ${AIDEV_SIBLING_CAP} — bỏ rule cho tầng này (hook vẫn chặn)`);
      continue;
    }
    for (const rp of fresh) kept.add(rp);
  }
  return [...kept];
}

/**
 * Gốc `<AIDEV_HOME>`: cả cây khi worktree nằm ngoài; khi worktree nằm trong (so mọi cặp dạng như cấu hình / realpath),
 * chỉ các mục anh em trên đường đi, có trần — không bao giờ sinh rule chặn chính worktree.
 * Có `pluginDir` (T-06-27): rule `Read` chừa thêm thư mục đó, rule `Edit` giữ như không có (plugin chỉ đọc).
 */
function aidevRules(e: SensitiveEntry, roots: SensitiveRoots, host: DenyRuleHost, pluginDir?: string): string[] {
  const rules = rulesOf(host);
  const homes = unique([roots.aidevHome, realOr(roots.aidevHome, host)]);
  const wts = unique([roots.worktree, realOr(roots.worktree, host)]);
  const except = (open: readonly string[]): string[] => {
    const pairs = homes.flatMap((h) => open.filter((w) => rules.isWithin(w, h) && rules.key(w) !== rules.key(h)).map((w) => [h, w] as const));
    if (pairs.length === 0) return forms(e, roots, host).flatMap(treeRules);
    return capLevels(pairs.flatMap(([h, w]) => aidevSiblings(h, w, open, host)), host).flatMap(treeRules);
  };
  const base = except(wts);
  if (pluginDir === undefined) return base;
  const read = except([...wts, ...unique([pluginDir, realOr(pluginDir, host)])]);
  return [...read.filter((r) => r.startsWith('Read(')), ...base.filter((r) => r.startsWith('Edit('))];
}

/** `~/…` cho mục dưới home: Claude Code tự resolve `~` theo home của nó — thêm cho chắc khi home của hai bên khác dạng. */
function homeRules(e: SensitiveEntry): string[] {
  if (e.root !== 'home') return [];
  const rp = `~/${e.rel.replace(GLOB_CHARS, '?')}`;
  return e.kind === 'tree' ? treeRules(rp) : both(rp);
}

/** Rule deny cho một lượt agent. Thứ tự ổn định (theo bảng), không trùng. */
export function buildDenyRules(roots: SensitiveRoots, host: DenyRuleHost, pluginDir?: string): string[] {
  const rules: string[] = [];
  for (const e of SENSITIVE_ENTRIES) {
    if (e.root === 'aidevHome' && !e.rel) rules.push(...aidevRules(e, roots, host, pluginDir));
    else rules.push(...forms(e, roots, host).flatMap((rp) => (e.kind === 'tree' ? treeRules(rp) : both(rp))), ...homeRules(e));
  }
  // Luật `!` ngay sau luật nó loại trừ (thứ tự có nghĩa với Claude Code); `Set` giữ lần xuất hiện đầu nên thứ tự còn nguyên.
  for (const g of SENSITIVE_NAME_GLOBS) rules.push(...both(`**/${g.glob}`), ...(g.except ?? []).flatMap((n) => both(`!**/${n}`)));
  return [...new Set(rules)];
}
