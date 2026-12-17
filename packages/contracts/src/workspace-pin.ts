// Ghim gitdir của worktree session và chặn agent đổi cấu hình git (review #225, #232; F10, F08 INV-07).
// Agent có shell trong worktree sửa được file `.git` trong cây (trỏ sang gitdir giả có HEAD / index / config riêng) và
// chạy được `git config` ghi vào `.git/config` dùng chung hay config toàn cục (filter, sshCommand… chạy khi engine gọi
// git). Nên: engine lấy `gitDir` từ repo chính lúc tạo worktree, lưu ở `sessions.workspace_json`, chạy mọi lệnh git trên
// worktree với `--git-dir` / `--work-tree` đó; chụp các khoá cấu hình nguy hiểm lúc tạo và so lại sau mỗi bước agent.
// Chỉ type + schema; cài đặt ở `adapters/git`, lõi gọi theo vòng đời workspace (T-10-08).
import { z } from 'zod';
import type { AbortSignalLike } from './common.ts';
import type { PushCheckedRequest, WorktreeAddRequest } from './process.ts';
import type { GitWorkspacePort } from './workspace.ts';

/** Gitdir tuyệt đối của worktree (`<repo>/.git/worktrees/<id>`), đọc từ repo chính lúc tạo, không từ file `.git` trong cây. */
export const GitDirSchema = z.string().min(1).max(4096);

export const GIT_CONFIG_SNAPSHOT_LIMITS = { files: 256, modulesDirs: 64, keys: 256, values: 64, value: 8192 } as const;

/**
 * Khoá nguy hiểm của một file cấu hình lúc chụp. `entries`: khoá như `git config --list` in (section / tên khoá viết
 * thường, subsection giữ nguyên) → các giá trị theo thứ tự. Chỉ khoá nguy hiểm (filter, textconv, sshCommand,
 * credential.helper, include…), không phải cả file.
 */
export const GitConfigFileSnapshotSchema = z.strictObject({
  path: z.string().min(1).max(4096),
  /** File có lúc chụp không; chưa có mà sau đó xuất hiện và git không đọc được → xoá được, có rồi thì không khôi phục được. */
  exists: z.boolean(),
  entries: z.record(
    z.string().min(1).max(1024),
    z.array(z.string().max(GIT_CONFIG_SNAPSHOT_LIMITS.value)).min(1).max(GIT_CONFIG_SNAPSHOT_LIMITS.values),
  ),
});
export type GitConfigFileSnapshot = z.infer<typeof GitConfigFileSnapshotSchema>;

/**
 * Ảnh chụp cấu hình git áp cho worktree: `config` / `config.worktree` của repo chung và của gitdir worktree, của từng
 * submodule đã khởi tạo, config toàn cục và các file chúng include. `modulesDirs`: thư mục `modules/` của các gitdir,
 * file `config` mới xuất hiện ở đó (submodule agent tự khởi tạo) cũng bị so.
 *
 * Giá trị là cấu hình thật trên máy dev (có thể gồm lệnh credential.helper / sshCommand): chỉ lưu cục bộ trong
 * `sessions.workspace_json`, không đưa vào log, audit export hay gửi cho provider.
 */
export const GitConfigSnapshotSchema = z.strictObject({
  worktree: z.string().min(1).max(4096),
  files: z.array(GitConfigFileSnapshotSchema).max(GIT_CONFIG_SNAPSHOT_LIMITS.files),
  modulesDirs: z.array(z.string().min(1).max(4096)).max(GIT_CONFIG_SNAPSHOT_LIMITS.modulesDirs),
});
export type GitConfigSnapshot = z.infer<typeof GitConfigSnapshotSchema>;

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
