// Ghim gitdir của worktree session và chặn agent đổi cấu hình git (review #225, #232; F10, F08 INV-07).
// Agent có shell trong worktree sửa được file `.git` trong cây (trỏ sang gitdir giả có HEAD / index / config riêng) và
// chạy được `git config` ghi vào `.git/config` dùng chung hay config toàn cục (filter, sshCommand… chạy khi engine gọi
// git). Nên: engine lấy `gitDir` từ repo chính lúc tạo worktree, lưu ở `sessions.workspace_json`, chạy mọi lệnh git trên
// worktree với `--git-dir` / `--work-tree` đó; chụp các khoá cấu hình nguy hiểm lúc tạo và so lại sau mỗi bước agent.
// Schema của `gitDir` và ảnh chụp ở `git-config-snapshot.ts` (tách để `workspace.ts` dùng không tạo vòng import).
// Chỉ type; cài đặt ở `adapters/git`, lõi gọi theo vòng đời workspace (T-10-08).
import type { AbortSignalLike } from './common.ts';
import type { GitConfigEnforceResult, GitConfigSnapshot } from './git-config-snapshot.ts';
import type { PushCheckedRequest, WorktreeAddRequest } from './process.ts';
import type { GitWorkspacePort } from './workspace.ts';

/**
 * Worktree kèm gitdir đã ghim: adapter chạy git với `--git-dir` / `--work-tree`, thiếu `gitDir` → từ chối. Thư mục `.git`
 * chung suy từ `gitDir` (`<common>/worktrees/<tên>` → `<common>`), adapter truyền `GIT_COMMON_DIR` theo đó, không đọc
 * file `<gitDir>/commondir` mà agent sửa được (review local #225). Vì suy được nên workspace không lưu thêm `commonDir`.
 */
export interface PinnedWorktree {
  worktree: string;
  gitDir: string;
}

type Req<K extends keyof GitWorkspacePort> = GitWorkspacePort[K] extends (req: infer R) => unknown ? R : never;

/**
 * Port mà lõi dùng cho worktree session (T-10-08): như `GitWorkspacePort`, nhưng mọi thao tác trên worktree nhận
 * `gitDir` đã ghim, và có hai thao tác chặn cấu hình. `headSha(worktree)` thừa kế từ S6 không ghim, lõi dùng `readHead`.
 *
 * Thứ tự lõi gọi cho một session: `addWorktree` → (submodule) → lưu `gitDir` vào workspace_json → với mỗi bước agent:
 * `captureConfig` ngay trước bước, lưu ảnh chụp → bước chạy → cây process của agent đã dừng → `enforceConfig` (có thay
 * đổi → bước fail, kết quả vào output của step run) → các lệnh git khác (`cleanTree`, `commit`…). Chụp lại trước mỗi
 * bước để thay đổi do dev làm giữa các bước (vd `gh auth setup-git` ghi config toàn cục) không bị coi là của agent. Nhiều session cùng repo dùng chung config repo
 * và config toàn cục: cách lõi phối hợp (ảnh chụp theo repo, báo cho session nào) do T-10-08 quyết.
 *
 * Phạm vi: file `scope: 'repo'` đổi → khôi phục được phần nguyên văn rồi dừng bước; file `scope: 'global'` đổi → chỉ dừng
 * bước và báo khoá nào đổi (`GitConfigEnforceResult`), không khôi phục (có thể là dev sửa). Lõi cho dev xem rồi chọn
 * chạy tiếp (chụp lại) hay huỷ.
 */
export interface PinnedGitWorkspacePort extends GitWorkspacePort {
  /** Như S6, kèm `gitDir`: entry trong `<common>/worktrees/` có `gitdir` trỏ ngược đúng `<path>/.git`. */
  addWorktree(req: WorktreeAddRequest): Promise<{ path: string; headSha: string; durationMs: number; gitDir: string }>;
  /**
   * Trước `add -A`: kiểm gốc và mọi submodule như `cleanTree` (file `.git` gốc trỏ đúng `gitDir`, `commondir` đúng; file
   * `.git` của submodule trỏ vào `modules/` của gitdir cha, không phải thư mục `.git` agent tạo). `add -A` hỏi trạng thái
   * submodule bằng git chạy theo `.git` trong submodule, nên `filter.*` agent đặt ở đó sẽ chạy (review Duet #225). Submodule
   * lấy từ gitlink trong index và trong HEAD. Kiểm lại sau `add -A`, trước `commit` (`add -A` thêm được gitlink mới: repo
   * lồng agent tạo, gitlink agent gỡ khỏi index). Cây không tin được → `dirty_tree`, không commit.
   */
  commitAll(req: Req<'commitAll'> & { gitDir: string }): Promise<{ sha: string | null }>;
  /** Thêm: push với `--recurse-submodules=no` (agent đặt `push.recurseSubmodules` không đẩy submodule lên repo khác). */
  pushChecked(req: PushCheckedRequest & { gitDir: string }): Promise<{ pushedSha: string }>;
  /**
   * Thêm: file `.git` ở gốc phải trỏ đúng `gitDir`, `commondir` đúng; submodule kiểm như `commitAll`; cây khác HEAD (so trên index tạm, bắt cả file mang
   * cờ assume-unchanged / skip-worktree hay giữ nguyên kích thước + mtime) → `dirty_tree`. `sparse`: cone lưu ở
   * `WorkspaceInfo.sparse`; có thì file ngoài cone không có trên đĩa không tính là xoá. Worktree sparse mà không truyền
   * → `dirty_tree`.
   */
  cleanTree(req: Req<'cleanTree'> & { gitDir: string; sparse?: readonly string[] }): Promise<void>;
  readHead(req: PinnedWorktree & { signal?: AbortSignalLike }): Promise<string>;
  /** Kiểm gốc và submodule trước `add -A`, và lại sau `add -A` trước `commit`, như `commitAll`; không tin được → `dirty_tree`. */
  commit(req: Req<'commit'> & { gitDir: string }): ReturnType<GitWorkspacePort['commit']>;
  baseStatus(req: Req<'baseStatus'> & { gitDir: string }): ReturnType<GitWorkspacePort['baseStatus']>;
  /** `gh` đọc remote qua git trong worktree: chạy với `GIT_DIR` / `GIT_WORK_TREE` của `gitDir`. */
  createPr(req: Req<'createPr'> & { gitDir: string }): ReturnType<GitWorkspacePort['createPr']>;
  /** Chụp khoá cấu hình nguy hiểm ngay trước mỗi bước agent; giá trị dễ chứa bí mật chỉ lưu băm. */
  captureConfig(req: PinnedWorktree & { signal?: AbortSignalLike }): Promise<GitConfigSnapshot>;
  /**
   * Kiểm `commondir` của `gitDir` (sai → ghi lại đúng), rồi so với ảnh chụp. Trả mọi thay đổi (`changes` rỗng = không
   * đổi); không ném vì có thay đổi. Trước khi trả, chỉ với file `scope: 'repo'`: gỡ khoá agent thêm, đặt lại giá trị
   * nguyên văn của khoá thường, đánh `restored: true`. Không khôi phục: khoá chỉ có băm bị đổi hay xoá, file có lúc chụp
   * mà nay git không đọc được, mọi file `scope: 'global'`. Lỗi khác (git không chạy được) vẫn ném.
   */
  enforceConfig(req: PinnedWorktree & { snapshot: GitConfigSnapshot; signal?: AbortSignalLike }): Promise<GitConfigEnforceResult>;
}
