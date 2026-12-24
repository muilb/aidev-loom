// T-08-07: quy tắc policy v1 (F08 R9, 02 §8) — hàm thuần trên dữ liệu diff `base..checkedSha`. Bước `policy` (T-08-08)
// đọc diff qua adapters/git (T-08-04), nạp nội dung các file `needsContent` rồi gọi `evaluatePolicy`.
import { HEURISTIC_POLICY_RULES, type PolicyFile, type PolicyRule, type PolicyViolation } from '@aidev/contracts';
import picomatch from 'picomatch';
import { configKeyChanged, countSkips, countTests, isTestFile } from './content.ts';

/** Một dòng của `git diff --raw -z` + numstat (+ nội dung khi cần). Đường dẫn theo git: `/`, tương đối gốc repo. */
export interface PolicyDiffEntry {
  /** A thêm, M sửa, D xoá, R đổi tên, C chép, T đổi loại (vd file ↔ gitlink). */
  status: 'A' | 'M' | 'D' | 'R' | 'C' | 'T';
  /** Đường dẫn sau (với D: đường dẫn đã xoá). */
  path: string;
  /** Đường dẫn trước khi đổi tên / chép; `null` với A / M / D / T. */
  oldPath: string | null;
  /** Mode git 6 chữ số (`000000` khi chưa có / đã xoá, `160000` = gitlink submodule). */
  oldMode: string;
  newMode: string;
  /** Numstat; `null` = file nhị phân. */
  added: number | null;
  deleted: number | null;
  /** Khi `added` / `deleted` null: số dòng của nội dung trước cộng sau; null hay vắng = không đếm được. */
  lines?: number | null;
  /**
   * Nội dung ở base / ở `checkedSha` (`null` khi không có file) — chỉ cần với file `needsContent`. `undefined` = chưa nạp
   * được: quy tắc `glob#khoá` coi là đã sửa (fail closed).
   */
  before?: string | null;
  after?: string | null;
}

/** Commit trong `base..checkedSha` có chạm `.aidev/memory/**` (ngoại lệ memory, 02 §8.2, F15 R40). */
export interface MemoryCommitInRange {
  sha: string;
  files: readonly string[];
  /** Hash nội dung các file của commit ở `checkedSha` (cùng cách tính với F15 R39). */
  contentHashAtChecked: string;
}

export interface PolicyInput {
  policy: PolicyFile;
  diff: readonly PolicyDiffEntry[];
  /** `memory_commits`: sha → `contentHash` đã duyệt. Phase 2 rỗng (F15 là Phase 3) → mọi thay đổi memory là vi phạm. */
  approvedMemory?: ReadonlyMap<string, string>;
  memoryCommits?: readonly MemoryCommitInRange[];
}

export const GITLINK_MODE = '160000';
export const MEMORY_GLOB = '.aidev/memory/**';
export const MAX_VIOLATIONS = 500;
const DETAIL_MAX = 2000;
/**
 * Windows không phân biệt hoa thường (`npm.CMD` chạy như `npm.cmd`, `.Claude/` được đọc như `.claude/`) → glob chặn so
 * không phân biệt hoa thường. Riêng `executables.allow` giữ phân biệt hoa thường (cho qua ít hơn).
 */
interface GlobOpts { dot: boolean; nocase?: boolean }
const GLOB: GlobOpts = { dot: true, nocase: true };
const GLOB_EXACT: GlobOpts = { dot: true };

/** Glob → hàm một tham số (matcher của picomatch nhận thêm `returnObject`, không truyền thẳng vào `find` / `some`). */
const glob = (patterns: string | readonly string[], opts: GlobOpts = GLOB): ((p: string) => boolean) => {
  const list = typeof patterns === 'string' ? [patterns] : [...patterns];
  if (list.some((x) => x.trim() === '')) throw new Error('policy: glob rỗng (vd `runner_config: "#khoá"` thiếu phần glob)');
  const m = picomatch(list, opts);
  return (p) => m(p);
};
/**
 * Glob của `protected_paths` / `runner_config` → hàm khớp đường dẫn, đúng cách bước `policy` so (`{dot: true, nocase: true}`).
 * Dùng chung cho tab Thay đổi (`session.diff`, T-03-12) để đánh dấu đúng những file bước `policy` sẽ chặn. Glob rỗng → ném.
 */
export const policyGlob = (patterns: readonly string[]): ((p: string) => boolean) => glob(patterns);
const isMemory = glob(MEMORY_GLOB);
const isGitlink = (e: PolicyDiffEntry): boolean => e.oldMode === GITLINK_MODE || e.newMode === GITLINK_MODE;
const paths = (e: PolicyDiffEntry): string[] => (e.oldPath === null ? [e.path] : [e.oldPath, e.path]);
const anyMatch = (patterns: readonly string[], opts: GlobOpts = GLOB): ((p: string) => boolean) =>
  patterns.length === 0 ? () => false : glob(patterns, opts);
const baseName = (p: string): string => (p.slice(p.lastIndexOf('/') + 1)).toLowerCase();

function violation(rule: PolicyRule, file: string | null, detail: string): PolicyViolation {
  return { rule, file: file === null ? null : file.slice(0, 1000), detail: detail.slice(0, DETAIL_MAX), heuristic: HEURISTIC_POLICY_RULES.includes(rule) };
}

interface Matchers {
  policy: PolicyFile;
  isProtected: (p: string) => boolean;
  runner: { match: (p: string) => boolean; key: string | null }[];
  deny: (p: string) => boolean;
  allow: (p: string) => boolean;
  tests: boolean;
}

/** Biên dịch glob một lần cho cả diff. `runner_config` dạng `glob#khoá`. */
function compile(policy: PolicyFile): Matchers {
  return {
    policy,
    isProtected: anyMatch(policy.protected_paths),
    runner: policy.runner_config.map((raw) => {
      const at = raw.indexOf('#');
      return at < 0 ? { match: glob(raw), key: null } : { match: glob(raw.slice(0, at)), key: raw.slice(at + 1) };
    }),
    deny: anyMatch(policy.executables.deny_new),
    allow: anyMatch(policy.executables.allow, GLOB_EXACT),
    tests: policy.tests.forbid_new_skip || policy.tests.forbid_test_count_drop,
  };
}

/** Thay đổi memory được cho qua: mọi commit trong khoảng chạm file đều đã duyệt và nội dung còn khớp hash đã duyệt. */
function memoryAllowed(input: PolicyInput, file: string): boolean {
  const touching = (input.memoryCommits ?? []).filter((c) => c.files.includes(file));
  if (touching.length === 0) return false;
  return touching.every((c) => input.approvedMemory?.get(c.sha) === c.contentHashAtChecked);
}

function protectedPaths(m: Matchers, input: PolicyInput, e: PolicyDiffEntry, out: PolicyViolation[]): void {
  if (isGitlink(e)) {
    out.push(violation('protected_paths', e.path, `Đổi con trỏ submodule (gitlink) ở ${e.path}`));
    return;
  }
  for (const p of paths(e)) {
    if (!m.isProtected(p)) continue;
    if (isMemory(p) && memoryAllowed(input, p)) continue;
    const why = isMemory(p) ? ' (thay đổi memory không nằm trong commit memory đã duyệt)' : '';
    out.push(violation('protected_paths', p, `Sửa đường dẫn được bảo vệ ${p}${why}`));
    return;
  }
}

function runnerConfig(m: Matchers, e: PolicyDiffEntry, out: PolicyViolation[]): void {
  for (const r of m.runner) {
    const hit = paths(e).find(r.match);
    if (hit === undefined) continue;
    let changed = true;
    // Đổi tên / chép vào hoặc ra khỏi glob = thêm / xoá file cấu hình; chưa nạp nội dung → coi như đã sửa (fail closed).
    const oneSide = e.oldPath !== null && r.match(e.oldPath) !== r.match(e.path);
    if (r.key !== null && !oneSide && e.before !== undefined && e.after !== undefined) {
      try {
        changed = configKeyChanged(hit, r.key, e.before, e.after);
      } catch {
        changed = true; // JSON hỏng → coi như đã sửa (an toàn)
      }
    }
    if (changed) {
      out.push(violation('runner_config', hit, r.key === null ? `Sửa cấu hình runner test ${hit}` : `Sửa ${r.key} trong ${hit}`));
      return;
    }
  }
}

function executables(m: Matchers, e: PolicyDiffEntry, out: PolicyViolation[]): void {
  const denied = (p: string): boolean => m.deny(p) && !m.allow(p);
  // Chỉ chuyển thư mục một file vốn đã bị cấm (giữ nguyên tên file) không tính là thêm mới. Đổi tên file / đuôi tính là
  // thêm: rename là suy đoán của git, xoá `.cmd` cũ + thêm `npm.cmd` giống ≥ 50 % vẫn là file mới. Chép (C) luôn tính.
  const moved = e.status === 'R' && e.oldPath !== null && denied(e.oldPath) && baseName(e.oldPath) === baseName(e.path);
  const isNew = e.status === 'A' || e.status === 'C' || (e.status === 'R' && !moved);
  if (isNew && e.newMode !== GITLINK_MODE && denied(e.path)) {
    out.push(violation('executables.deny_new', e.path, `Thêm file chạy được ${e.path}`));
  }
}

/** Quy tắc trên một file (không gồm hai quy tắc tính trên cả diff). */
function perFile(m: Matchers, input: PolicyInput, e: PolicyDiffEntry, out: PolicyViolation[]): void {
  protectedPaths(m, input, e, out);
  runnerConfig(m, e, out);
  executables(m, e, out);
  if (m.policy.tests.forbid_new_skip && paths(e).some(isTestFile)) {
    const before = countSkips(e.before ?? null);
    const after = countSkips(e.after ?? null);
    if (after > before) out.push(violation('tests.forbid_new_skip', e.path, `Thêm ${after - before} chỗ bỏ qua test trong ${e.path}`));
  }
}

/** File này có cần nội dung trước / sau không (khoá `runner_config`, heuristic `tests`). Bước chỉ nạp nội dung file này. */
export function needsContent(policy: PolicyFile): (e: PolicyDiffEntry) => boolean {
  const m = compile(policy);
  return (e) => !isGitlink(e) && ((m.tests && paths(e).some(isTestFile)) || m.runner.some((r) => r.key !== null && paths(e).some(r.match)));
}

/** Số test trong các file test có trong diff, trước và sau. Heuristic. */
function testCount(diff: readonly PolicyDiffEntry[]): { before: number; after: number } {
  let before = 0;
  let after = 0;
  for (const e of diff) {
    if (e.oldPath !== null ? isTestFile(e.oldPath) : isTestFile(e.path)) before += countTests(e.before ?? null);
    if (isTestFile(e.path)) after += countTests(e.after ?? null);
  }
  return { before, after };
}

/** Hai quy tắc tính trên cả diff (đặt trước vi phạm từng file để không bị cắt). */
function wholeDiff(input: PolicyInput, out: PolicyViolation[]): void {
  const { policy, diff } = input;
  if (policy.tests.forbid_test_count_drop) {
    const n = testCount(diff);
    if (n.after < n.before) out.push(violation('tests.forbid_test_count_drop', null, `Số test trong các file đã sửa giảm từ ${n.before} xuống ${n.after}`));
  }
  if (policy.max_diff_lines !== undefined) {
    // File git không đếm (nhị phân, quá lớn): tính theo số dòng của nội dung; không có cả số đó thì để người duyệt xem.
    const count = (e: PolicyDiffEntry): number | null => (e.added !== null && e.deleted !== null ? e.added + e.deleted : isGitlink(e) ? 0 : (e.lines ?? null));
    const unknown = diff.filter((e) => count(e) === null);
    if (unknown.length > 0) {
      const names = unknown.slice(0, 5).map((e) => e.path).join(', ');
      out.push(violation('max_diff_lines', unknown.length === 1 ? (unknown[0]?.path ?? null) : null, `Không đếm được số dòng đổi của ${unknown.length} file (nhị phân hoặc quá lớn): ${names}${unknown.length > 5 ? ', …' : ''}`));
    }
    const lines = diff.reduce((s, e) => s + (count(e) ?? 0), 0);
    if (lines > policy.max_diff_lines) out.push(violation('max_diff_lines', null, `Diff có ${lines} dòng, vượt giới hạn ${policy.max_diff_lines}`));
  }
}

/**
 * Chạy mọi quy tắc v1 (R9): quy tắc trên cả diff trước, rồi theo thứ tự file trong diff. Quá `MAX_VIOLATIONS` → mục cuối
 * ghi số vi phạm còn ẩn (người override biết danh sách chưa đủ). Glob rỗng trong policy → ném lỗi (bước báo `config_error`).
 */
export function evaluatePolicy(input: PolicyInput): PolicyViolation[] {
  const m = compile(input.policy);
  const out: PolicyViolation[] = [];
  wholeDiff(input, out);
  for (const e of input.diff) perFile(m, input, e, out);
  if (out.length <= MAX_VIOLATIONS) return out;
  const hidden = out.length - (MAX_VIOLATIONS - 1);
  const last = out[MAX_VIOLATIONS - 1] as PolicyViolation;
  const more = ` (và ${hidden - 1} vi phạm khác không hiện, giới hạn ${MAX_VIOLATIONS})`;
  return [...out.slice(0, MAX_VIOLATIONS - 1), { ...last, detail: `${last.detail.slice(0, DETAIL_MAX - more.length)}${more}` }];
}
