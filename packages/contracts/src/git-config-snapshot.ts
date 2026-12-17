// Schema `gitDir` đã ghim và ảnh chụp cấu hình git của worktree session (review #225, #232), lưu ở
// `sessions.workspace_json`. Port dùng chúng ở `workspace-pin.ts`.
import { z } from 'zod';

/** Gitdir tuyệt đối của worktree (`<repo>/.git/worktrees/<id>`), đọc từ repo chính lúc tạo, không từ file `.git` trong cây. */
export const GitDirSchema = z.string().min(1).max(4096);

export const GIT_CONFIG_SNAPSHOT_LIMITS = { files: 256, modulesDirs: 64, values: 64, value: 8192 } as const;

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
