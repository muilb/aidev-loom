// Interface chạy process và thao tác git tối thiểu (01 §3.1: kernel chỉ biết interface; cài đặt ở
// `adapters/process`, `adapters/git`). Spike S6 — ADR-006. Chỉ kiểu, không có hành vi.

import type { AbortSignalLike } from './common.ts';

/** Vì sao process dừng. `exited` = tự thoát (xem `exitCode`). */
export type ProcessOutcome = 'exited' | 'timeout' | 'aborted' | 'output_limit' | 'spawn_error';

/** Cách kill cây tiến trình đã dùng. `taskkill` = dự phòng khi không nạp được Job Object. */
export type TreeKillMethod = 'job-object' | 'taskkill';

interface RunCommon {
  /** Thư mục làm việc (đường dẫn tuyệt đối). Không bao giờ dùng để tìm executable. */
  cwd: string;
  /** Hết hạn → kill cả cây, `outcome: 'timeout'`. */
  timeoutMs: number;
  /** Huỷ → kill cả cây, `outcome: 'aborted'`. */
  signal?: AbortSignalLike;
  /** Tên biến lấy thêm từ env của engine, ngoài allowlist cơ bản (02 §5: biến của provider / project). */
  passEnv?: readonly string[];
  /** Biến đặt tường minh cho process con (ghi đè). */
  setEnv?: Readonly<Record<string, string>>;
  /** Tên biến không bao giờ được truyền, kể cả khi có trong `passEnv` / `setEnv` (vd khoá decision provider). */
  neverPassEnv?: readonly string[];
  /** Giới hạn mỗi luồng stdout / stderr (byte). Mặc định 10 MB (02 §6.2). Vượt → kill cả cây. */
  maxOutputBytes?: number;
  /** Ghi vào stdin rồi đóng. Không có → stdin rỗng. */
  stdin?: string;
}

/** Chạy một executable với argv, không qua shell (execFile). */
export interface ProcessRunRequest extends RunCommon {
  /** Tên lệnh (resolve qua PATH tuyệt đối, bỏ cwd và mục tương đối) hoặc đường dẫn tuyệt đối. */
  command: string;
  args: readonly string[];
}

/** Chạy một dòng lệnh bằng shell của hệ điều hành (check `run` / `setup` đã được tin cậy — INV-21, 02 §6.3). */
export interface ShellRunRequest extends RunCommon {
  commandLine: string;
}

export interface ProcessResult {
  outcome: ProcessOutcome;
  /** `null` khi bị kill hoặc không spawn được. */
  exitCode: number | null;
  /** Phần cuối stdout / stderr, tối đa `maxOutputBytes` mỗi luồng (UTF-8). Chưa che secret. */
  stdout: string;
  stderr: string;
  /** Output thật dài hơn phần trả về. */
  truncated: boolean;
  durationMs: number;
  treeKill: TreeKillMethod;
  /** Thời gian từ lúc ra lệnh kill tới khi process gốc thoát (chỉ khi bị kill). NFR-05. */
  stopMs?: number;
  /** Lý do khi `spawn_error`. */
  error?: string;
}

export interface ProcessRunner {
  run(req: ProcessRunRequest): Promise<ProcessResult>;
  runShell(req: ShellRunRequest): Promise<ProcessResult>;
}

/** Lỗi workspace có thể resume (F10: `failed: workspace_error`). */
export type WorkspaceErrorReason =
  | 'lock_busy'
  | 'git_failed'
  | 'head_mismatch'
  | 'push_rejected'
  | 'remote_mismatch'
  /** `origin` lúc đẩy khác địa chỉ app đã ghi nhận (lúc tạo session, hay lúc thêm project với PR bài học): không đẩy gì (F10 R5). */
  | 'remote_changed'
  | 'lfs_push_failed'
  | 'dirty_tree'
  /** Remote từ chối vì branch đã có commit khác; không bao giờ force (F10 R5). */
  | 'non_fast_forward'
  /** Branch ngoài `refs/heads/aidev/<user>/` của chính dev (F10 R7, R9). */
  | 'namespace_violation'
  /** Chưa từng fetch được `origin/<base>`; gợi ý chọn base local (F10 R1c). */
  | 'fetch_failed'
  /** `baseSha` không còn là tổ tiên HEAD: agent đã rebase / reset (F10 R4). */
  | 'base_not_ancestor'
  /** Agent đổi khoá cấu hình git nguy hiểm (filter, sshCommand…) trong bước vừa rồi; đã khôi phục khi được, bước dừng. */
  | 'git_config_changed'
  /** Đẩy tiếp vào PR cũ (F10 R8b): PR đã gộp hoặc đóng; branch của PR có commit khác lúc tách; link là PR của branch khác hoặc
   * đến từ repo khác; không đọc được PR để kiểm. */
  | 'pr_not_open'
  | 'pr_head_moved'
  | 'pr_branch_mismatch'
  | 'pr_unreadable';

export interface WorktreeAddRequest {
  /** Thư mục repo chính (hoặc một worktree bất kỳ của nó). */
  repo: string;
  /** Thư mục worktree mới (chưa tồn tại). */
  path: string;
  branch: string;
  startSha: string;
  /** Danh sách thư mục cone mode; có → `--no-checkout` + `sparse-checkout set --cone` + checkout. */
  sparse?: readonly string[];
  /** Repo có `.gitmodules` → `submodule update --init --recursive`. */
  submodules?: boolean;
  /** Để file LFS ở dạng con trỏ, không tải nội dung (F10 R18). */
  skipLfs?: boolean;
  signal?: AbortSignalLike;
}

/** Địa chỉ `origin` mà app đã ghi nhận, kiểm ngay trước khi đẩy (F10 R5). */
export interface ExpectedOrigin {
  /** `at`: mọi nơi lấy về và đẩy lên của `origin`, như git thật sự dùng. */
  matches(at: { fetch: readonly string[]; push: readonly string[] }): boolean;
  /** Người dùng làm gì để đi tiếp, ghi vào lỗi `remote_changed`. */
  fix: string;
}

export interface PushCheckedRequest {
  worktree: string;
  remote: string;
  /** Commit đã qua check/policy (INV-06). HEAD của worktree phải bằng sha này. */
  checkedSha: string;
  /** Tên branch đích, không có tiền tố `refs/heads/`; Phase 2 chỉ nhận `aidev/<user>/…` của chính dev (F10 R7). */
  branch: string;
  /** Repo có LFS → `git lfs push <remote> <sha>` trước khi push ref. */
  lfs: boolean;
  /**
   * Namespace của dev (F10 R7): adapter F10 chỉ push lên `aidev/<user>/…` khớp giá trị này; vắng → từ chối push
   * (`namespace_violation`). Tuỳ chọn ở kiểu chỉ để code S6 hiện có vẫn biên dịch.
   */
  user?: string;
  /** Vắng = không có gì để so (session tạo trước khi app ghi nhận địa chỉ `origin`). */
  expectOrigin?: ExpectedOrigin | undefined;
  signal?: AbortSignalLike;
}

/** Thao tác git tối thiểu của S6 (phần nền cho F10/F08; chưa phải hành vi feature đầy đủ). */
export interface Workspace {
  addWorktree(req: WorktreeAddRequest): Promise<{ path: string; headSha: string; durationMs: number }>;
  /** `add -A` + commit không hook, không ký. `sha: null` khi không có thay đổi. */
  commitAll(req: { worktree: string; message: string; signal?: AbortSignalLike }): Promise<{ sha: string | null }>;
  pushChecked(req: PushCheckedRequest): Promise<{ pushedSha: string }>;
  /** Cây sạch (INV-07): `clean -ffdx` trừ `keepDirs`; tracked file bị sửa → lỗi `dirty_tree`. */
  cleanTree(req: { worktree: string; keepDirs: readonly string[]; signal?: AbortSignalLike }): Promise<void>;
  headSha(worktree: string): Promise<string>;
}
