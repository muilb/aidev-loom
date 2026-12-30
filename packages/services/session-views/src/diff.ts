// @aidev/service-session-views (diff) — `session.diff` (F03 R5, plan F03 Phase 2 §2, T-03-11): tab Thay đổi của màn session.
// Chỉ đọc: worktree + `baseSha` từ `sessions.workspace_json` (F10 §6), policy từ snapshot (INV-04), diff qua `DiffPort`
// (engine-host nối `adapters/git`, T-03-12). Danh sách ≤ `DIFF_FILES_MAX` file (INV-11), một file ≤ `DIFF_FILE_MAX_BYTES`.
import {
  ApiFailure, DEFAULT_POLICY, DIFF_FILE_MAX_BYTES, DIFF_FILES_MAX, PolicyFileSchema, WorkspaceInfoSchema, apiError, mergePolicy,
  utf8Bytes, type ApiOutput, type ApiParsedInput, type DiffFileView, type PolicyFile,
} from '@aidev/contracts';
import { readSnapshot, requireSessionRow, type KernelRouter, type KernelServices } from '@aidev/kernel';

/** Một dòng diff như `readDiff` của `adapters/git` trả (raw + numstat); port nối thẳng được. */
export interface DiffFile {
  status: 'A' | 'M' | 'D' | 'R' | 'C' | 'T';
  path: string;
  /** Đường dẫn trước khi đổi tên / chép; `null` với A / M / D / T. */
  oldPath: string | null;
  /** Mode git 6 chữ số; `160000` = gitlink submodule. */
  oldMode: string;
  newMode: string;
  /** Numstat; `null` = nhị phân. */
  added: number | null;
  deleted: number | null;
}

/** Unified diff của một file, đã cắt ở `maxBytes` (như `filePatch` của `adapters/git`). */
export interface FileDiff {
  patch: string;
  truncated: boolean;
  binary: boolean;
}

/**
 * Worktree của session kèm gitdir đã ghim (`workspace_json.gitDir`, `workspace-pin.ts`): port chạy git với
 * `--git-dir` / `--work-tree` đó, không theo file `.git` trong cây mà agent sửa được. `gitDir: null` = session tạo trước
 * khi có trường này: port tự lấy lại từ `<common>/worktrees/` của repo chính (như lõi), không đọc file `.git` trong cây.
 */
export interface DiffWorktree {
  worktree: string;
  gitDir: string | null;
}

/**
 * Port đọc diff do engine-host nối (T-03-12, `adapters/git`, chỉ đọc, không khoá repo). `from` / `to` là sha đầy đủ;
 * `head` đọc HEAD của worktree (adapter chỉ nhận sha đầy đủ).
 */
export interface DiffPort {
  head(wt: DiffWorktree): Promise<string>;
  files(wt: DiffWorktree, from: string, to: string): Promise<DiffFile[]>;
  file(wt: DiffWorktree, from: string, to: string, file: { path: string; oldPath: string | null }, maxBytes: number): Promise<FileDiff>;
}

/**
 * Biên dịch danh sách glob thành hàm khớp đường dẫn. engine-host nối cùng cách so với bước `policy` (picomatch
 * `{dot: true, nocase: true}`, `steps/policy`), để tab Thay đổi đánh dấu đúng những file bước `policy` sẽ chặn.
 */
export type GlobCompiler = (globs: readonly string[]) => (path: string) => boolean;

export interface DiffViewDeps {
  port: DiffPort;
  globs: GlobCompiler;
}

const GITLINK_MODE = '160000';
/** Trần đường dẫn của contract (`DiffPathSchema`, `session-run.ts`): file vượt trần bị bỏ khỏi danh sách, tính vào `moreFiles`. */
const DIFF_PATH_MAX = 1000;
const STATUS: Record<DiffFile['status'], DiffFileView['status']> = {
  A: 'added', M: 'modified', D: 'deleted', R: 'renamed', C: 'copied', T: 'type_changed',
};

type Range = { wt: DiffWorktree; from: string; to: string };

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** Worktree + khoảng diff của session: `from..to` khi có, vắng = `baseSha..HEAD`. Chưa có / hỏng workspace → `not_found`. */
async function rangeOf(services: KernelServices, port: DiffPort, input: ApiParsedInput<'session.diff'>): Promise<Range> {
  requireSessionRow(services.db, input.sessionId);
  const raw = services.db.prepare('SELECT workspace_json AS w FROM sessions WHERE id = ?').get<{ w: string | null }>(input.sessionId)?.w;
  const ws = raw ? WorkspaceInfoSchema.safeParse(parseJson(raw)) : undefined;
  if (!ws?.success) throw new ApiFailure(apiError('not_found', `Session ${input.sessionId} chưa có workspace`, { reason: 'workspace_missing' }));
  const wt: DiffWorktree = { worktree: ws.data.path, gitDir: ws.data.gitDir ?? null };
  if (input.from !== undefined && input.to !== undefined) return { wt, from: input.from, to: input.to };
  return { wt, from: ws.data.baseSha, to: await port.head(wt) };
}

/**
 * Policy của snapshot: khe `policy` là chính `PolicyFile` đã hợp (T-08-12 ghi, kể cả session không project). Luôn hợp thêm
 * `DEFAULT_POLICY` (hợp chỉ thêm, 02 §8.2): snapshot chưa ghi policy hoặc ghi sai dạng vẫn đánh dấu theo mặc định.
 */
export function snapshotPolicy(slot: unknown): PolicyFile {
  const parsed = PolicyFileSchema.safeParse(slot);
  return parsed.success ? mergePolicy(DEFAULT_POLICY, parsed.data) : DEFAULT_POLICY;
}

interface Marks {
  isProtected: (f: DiffFile) => boolean;
  isRunnerConfig: (f: DiffFile) => boolean;
}

/** Cùng quy tắc bước `policy` (F08 R9): xét cả đường dẫn cũ khi đổi tên; đổi con trỏ submodule = đường dẫn bảo vệ. */
function marks(policy: PolicyFile, globs: GlobCompiler): Marks {
  const compile = (list: readonly string[]) => (list.length === 0 ? () => false : globs(list));
  const prot = compile(policy.protected_paths);
  // `glob#khoá`: tab Thay đổi đánh dấu theo file (khoá chỉ bước `policy` xét, cần nội dung hai phía).
  const runner = compile(policy.runner_config.map((r) => (r.includes('#') ? r.slice(0, r.indexOf('#')) : r)).filter((r) => r !== ''));
  const paths = (f: DiffFile) => (f.oldPath === null ? [f.path] : [f.oldPath, f.path]);
  return {
    isProtected: (f) => f.oldMode === GITLINK_MODE || f.newMode === GITLINK_MODE || paths(f).some(prot),
    isRunnerConfig: (f) => paths(f).some(runner),
  };
}

function viewOf(f: DiffFile, m: Marks): DiffFileView {
  const binary = f.added === null || f.deleted === null;
  const status = STATUS[f.status];
  const renamed = status === 'renamed' || status === 'copied';
  return {
    path: f.path,
    ...(renamed ? { oldPath: f.oldPath ?? f.path } : {}),
    status,
    added: binary ? null : f.added,
    deleted: binary ? null : f.deleted,
    protected: m.isProtected(f),
    runnerConfig: m.isRunnerConfig(f),
    binary,
  };
}

/** Cắt chuỗi ở `max` byte UTF-8, không để lại nửa ký tự. */
function capUtf8(s: string, max: number): { text: string; cut: boolean } {
  if (utf8Bytes(s) <= max) return { text: s, cut: false };
  return { text: Buffer.from(s, 'utf8').subarray(0, max).toString('utf8').replace(/\uFFFD+$/, ''), cut: true };
}

/** `session.diff`: danh sách file (≤ 500, `moreFiles`) hoặc hunk của một file (tải khi bung). */
export async function sessionDiff(services: KernelServices, deps: DiffViewDeps, input: ApiParsedInput<'session.diff'>): Promise<ApiOutput<'session.diff'>> {
  const { wt, from, to } = await rangeOf(services, deps.port, input);
  const all = await deps.port.files(wt, from, to);
  if (input.file === undefined) {
    const row = requireSessionRow(services.db, input.sessionId);
    const m = marks(snapshotPolicy(readSnapshot(services.db, row.snapshot).slots.policy), deps.globs);
    const fits = (f: DiffFile) => f.path.length <= DIFF_PATH_MAX && (f.oldPath === null || f.oldPath.length <= DIFF_PATH_MAX);
    const shown = all.filter(fits).slice(0, DIFF_FILES_MAX);
    return { files: shown.map((f) => viewOf(f, m)), moreFiles: all.length - shown.length };
  }
  // Chỉ file có trong diff: không đưa đường dẫn tuỳ ý xuống git, và lấy `oldPath` để git thấy cặp đổi tên.
  const hit = all.find((f) => f.path === input.file);
  if (!hit) throw new ApiFailure(apiError('not_found', `File ${input.file} không có trong diff`, { reason: 'file_not_in_diff' }));
  const d = await deps.port.file(wt, from, to, { path: hit.path, oldPath: hit.oldPath }, DIFF_FILE_MAX_BYTES);
  const hunks = d.binary ? { text: '', cut: false } : capUtf8(d.patch, DIFF_FILE_MAX_BYTES);
  return { file: { path: hit.path, hunks: hunks.text, truncated: d.truncated || hunks.cut, binary: d.binary } };
}

/** Đăng ký query `session.diff` (F03 R5). engine-host nối qua `registerSessionViewHandlers(router, { diff })` (T-03-12). */
export function registerDiffViewHandlers(router: KernelRouter, deps: DiffViewDeps): void {
  router.handle('session.diff', (input) => sessionDiff(router.services, deps, input));
}
