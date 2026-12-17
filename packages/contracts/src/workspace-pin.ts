// Ghim gitdir của worktree session và chặn agent đổi cấu hình git (review #225, #232; F10, F08 INV-07).
// Agent có shell trong worktree sửa được file `.git` trong cây (trỏ sang gitdir giả có HEAD / index / config riêng) và
// chạy được `git config` ghi vào `.git/config` dùng chung hay config toàn cục (filter, sshCommand… chạy khi engine gọi
// git). Nên: engine lấy `gitDir` từ repo chính lúc tạo worktree, lưu ở `sessions.workspace_json`, chạy mọi lệnh git trên
// worktree với `--git-dir` / `--work-tree` đó; chụp các khoá cấu hình nguy hiểm lúc tạo và so lại sau mỗi bước agent.
// Schema của `gitDir` và ảnh chụp ở `git-config-snapshot.ts` (tách để `workspace.ts` dùng không tạo vòng import).
// Chỉ type; cài đặt ở `adapters/git`, lõi gọi theo vòng đời workspace (T-10-08).
import type { AbortSignalLike } from './common.ts';
import type { GitConfigSnapshot } from './git-config-snapshot.ts';
import type { PushCheckedRequest, WorktreeAddRequest } from './process.ts';
import type { GitWorkspacePort } from './workspace.ts';

/** Worktree kèm gitdir đã ghim: adapter chạy git với `--git-dir` / `--work-tree`, thiếu `gitDir` → từ chối. */
export interface PinnedWorktree {
  worktree: string;
  gitDir: string;
}

type Req<K extends keyof GitWorkspacePort> = GitWorkspacePort[K] extends (req: infer R) => unknown ? R : never;

/**
 * Port mà lõi dùng cho worktree session (T-10-08): như `GitWorkspacePort`, nhưng mọi thao tác trên worktree nhận
 * `gitDir` đã ghim, và có hai thao tác chặn cấu hình. `headSha(worktree)` thừa kế từ S6 không ghim, lõi dùng `readHead`.
 *
 * Thứ tự lõi gọi: `addWorktree` → (submodule / sparse) → `captureConfig` → lưu `gitDir` + ảnh chụp vào workspace_json →
 * mỗi bước agent xong và cây process của agent đã dừng → `enforceConfig` → các lệnh git khác (`cleanTree`, `commit`…).
 */
export interface PinnedGitWorkspacePort extends GitWorkspacePort {
  /** Như S6, kèm `gitDir`: entry trong `<common>/worktrees/` có `gitdir` trỏ ngược đúng `<path>/.git`. */
  addWorktree(req: WorktreeAddRequest): Promise<{ path: string; headSha: string; durationMs: number; gitDir: string }>;
  commitAll(req: Req<'commitAll'> & { gitDir: string }): Promise<{ sha: string | null }>;
  pushChecked(req: PushCheckedRequest & { gitDir: string }): Promise<{ pushedSha: string }>;
  /** Thêm: file `.git` ở gốc phải trỏ đúng `gitDir`; file đã track mang cờ assume-unchanged / skip-worktree mà có trên đĩa → `dirty_tree`. */
  cleanTree(req: Req<'cleanTree'> & { gitDir: string }): Promise<void>;
  readHead(req: PinnedWorktree & { signal?: AbortSignalLike }): Promise<string>;
  commit(req: Req<'commit'> & { gitDir: string }): ReturnType<GitWorkspacePort['commit']>;
  baseStatus(req: Req<'baseStatus'> & { gitDir: string }): ReturnType<GitWorkspacePort['baseStatus']>;
  /** `gh` đọc remote qua git trong worktree: chạy với `GIT_DIR` / `GIT_WORK_TREE` của `gitDir`. */
  createPr(req: Req<'createPr'> & { gitDir: string }): ReturnType<GitWorkspacePort['createPr']>;
  /** Chụp khoá cấu hình nguy hiểm, gọi trước khi agent chạy bước đầu. */
  captureConfig(req: PinnedWorktree & { signal?: AbortSignalLike }): Promise<GitConfigSnapshot>;
  /**
   * So với ảnh chụp; có khoá bị thêm / đổi / xoá → khôi phục đúng các khoá đó rồi ném lỗi `git_config_changed` (bước
   * dừng, kể cả khi đã khôi phục). Không khôi phục được (file bị ghi hỏng) → vẫn `git_config_changed`, thông báo nói rõ.
   */
  enforceConfig(req: { snapshot: GitConfigSnapshot; signal?: AbortSignalLike }): Promise<void>;
}
