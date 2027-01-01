// Port worktree của lõi: tạo worktree của session, đọc HEAD, file đổi và cấu hình git của nó. Bản cài ở engine-host.
import type { GitConfigEnforceResult, GitConfigSnapshot, WorkspacePin } from '@aidev/contracts';

/** Worktree vừa tạo (`<AIDEV_HOME>/worktrees/<sessionId>`, branch `aidev/<user>/<seq>-<slug>`, F10 R1). */
export interface CreatedWorktree {
  path: string;
  branch: string;
  headSha: string;
  /** Gitdir đọc từ repo chính lúc tạo; mọi lệnh git sau trên worktree chạy với nó (`workspace-pin.ts`). */
  gitDir: string;
  durationMs: number;
}

/**
 * Port worktree của lõi (T-10-08). Lỗi có `code: 'config_error'` (vd. thiếu `git lfs`) → session `config_error`; lỗi khác
 * → `workspace_error`. `create` lỗi giữa chừng phải dọn phần vừa tạo để gọi lại được (`addWorktree` của adapter).
 */
export interface SessionWorktreePort {
  create(req: {
    repo: string;
    sessionId: string;
    seq: number;
    title: string;
    workflowId: string;
    pin: WorkspacePin;
    signal: AbortSignal;
  }): Promise<CreatedWorktree>;
  /** HEAD của worktree, chạy git với `gitDir` đã ghim. */
  readHead(req: { path: string; gitDir: string }): Promise<string>;
  /**
   * File đổi so với commit base đã chốt (`baseSha`, contracts `WorkspaceHandle.changedFiles`, Owner chốt 2026-12-18):
   * gồm commit đã có trên branch và thay đổi chưa commit (đã theo dõi sửa / xoá + file mới chưa theo dõi), đường dẫn
   * tương đối dấu `/`. Dùng cho bàn giao `continue_session` (F06 R15) và tóm tắt episode (F15 R3).
   */
  changedFiles(req: { path: string; gitDir: string; baseSha: string }): Promise<readonly string[]>;
  /**
   * Trạng thái nội dung của các file đổi so với `baseSha` (T-06-19): đường dẫn → SHA-256 nội dung hiện tại, `null` = đã
   * xoá. `steps/agent` so trước / sau lượt để ra file đổi TRONG lượt (`filesChanged`, `no_changes`). Vắng → lõi chỉ so
   * danh sách đường dẫn (không thấy file đã đổi từ trước bị sửa tiếp).
   */
  fileStates?(req: { path: string; gitDir: string; baseSha: string }): Promise<Readonly<Record<string, string | null>>>;
  /**
   * Chụp khoá cấu hình git nguy hiểm áp cho worktree ngay trước mỗi lượt agent (`PinnedGitWorkspacePort.captureConfig`).
   * Vượt trần của ảnh chụp (hơn 512 khoá nguy hiểm trong một file…) hay `commondir` sai → ném, lượt agent không chạy.
   */
  captureConfig(req: { path: string; gitDir: string }): Promise<GitConfigSnapshot>;
  /** Sau lượt agent: so với ảnh chụp, khôi phục config repo khi được, trả từng thay đổi (`changes` rỗng = không đổi). */
  enforceConfig(req: { path: string; gitDir: string; snapshot: GitConfigSnapshot }): Promise<GitConfigEnforceResult>;
  /** Trước bước chạy lệnh của project; hàm trả về gọi sau bước: null = địa chỉ `origin` không đổi, khác thì như `enforceConfig`. Vắng → không so. */
  watchOrigin?(req: { path: string; gitDir: string }): Promise<() => Promise<GitConfigEnforceResult | null>>;
}
