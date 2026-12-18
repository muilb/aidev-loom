// Schema `gitDir` đã ghim và ảnh chụp cấu hình git của worktree session (review #225, #232), lưu ở
// `sessions.workspace_json`. Port dùng chúng ở `workspace-pin.ts`.
import { z } from 'zod';

/** Gitdir tuyệt đối của worktree (`<repo>/.git/worktrees/<id>`), đọc từ repo chính lúc tạo, không từ file `.git` trong cây. */
export const GitDirSchema = z.string().min(1).max(4096);

export const GIT_CONFIG_SNAPSHOT_LIMITS = { files: 256, modulesDirs: 64, values: 64, value: 8192 } as const;

const Sha256HexSchema = z.string().regex(/^[0-9a-f]{64}$/);

/**
 * Khoá cấu hình mà giá trị dễ chứa bí mật (URL kèm token, header xác thực, proxy có mật khẩu, mọi khoá `credential.*`).
 * Khoá đã viết như `git config --list` in (section / tên viết thường). Ảnh chụp chỉ lưu băm của giá trị các khoá này.
 */
export const GIT_CONFIG_SECRET_KEY_PATTERNS: readonly RegExp[] = [
  /^remote\..+\.(url|pushurl|proxy)$/,
  /^submodule\..+\.url$/,
  /^url\..+\.(insteadof|pushinsteadof)$/,
  /^http\.(.+\.)?(extraheader|proxy)$/,
  /^credential\./,
];

/** Giá trị của `key` chỉ được lưu dạng băm (Owner 2026-12-17, review #234). */
export function isSecretGitConfigKey(key: string): boolean {
  return GIT_CONFIG_SECRET_KEY_PATTERNS.some((re) => re.test(key));
}

/** Section mà subsection là URL (`http.<url>.*`, `credential.<url>.*`, `url.<base>.*`): subsection cũng chỉ lưu dạng băm. */
export const GIT_CONFIG_URL_SECTIONS: readonly string[] = ['http', 'credential', 'url'];

/**
 * Một giá trị trong ảnh chụp: nguyên văn với khoá thường (khôi phục được), hoặc `{ sha256 }` với khoá dễ chứa bí mật
 * (`isSecretGitConfigKey`): `sha256` = SHA-256 hex của `salt` (của ảnh chụp) nối với giá trị. Giá trị băm chỉ dùng để
 * phát hiện thay đổi; engine không khôi phục được giá trị cũ, dev tự sửa.
 */
export const GitConfigValueSchema = z.union([
  z.string().max(GIT_CONFIG_SNAPSHOT_LIMITS.value),
  z.strictObject({ sha256: Sha256HexSchema }),
]);
export type GitConfigValue = z.infer<typeof GitConfigValueSchema>;

/**
 * Khoá nguy hiểm của một file cấu hình lúc chụp. `entries`: khoá như `git config --list` in (section / tên khoá viết
 * thường, subsection giữ nguyên) → các giá trị theo thứ tự. Khoá thuộc `GIT_CONFIG_URL_SECTIONS` có subsection thì
 * subsection ghi thành `sha256:<hex>` (băm như giá trị), vd `http.sha256:<hex>.extraheader`. Chỉ khoá nguy hiểm
 * (filter, textconv, sshCommand, credential, include, remote url…), không phải cả file, không có nội dung thô.
 */
export const GitConfigFileSnapshotSchema = z.strictObject({
  path: z.string().min(1).max(4096),
  /**
   * `repo`: config của repo chung, gitdir worktree, submodule và file chúng include (chỉ engine và agent ghi được trong
   * lúc session chạy). `global`: config toàn cục, hệ thống và file chúng include (dev cũng có thể sửa lúc session chạy,
   * vd `gh auth setup-git`). Đổi ở `global` → vẫn dừng bước nhưng không khôi phục gì: engine không phân biệt được dev
   * hay agent sửa.
   */
  scope: z.enum(['repo', 'global']),
  /** File có lúc chụp không. File có lúc chụp mà sau đó git không đọc được → không khôi phục được (không lưu nội dung). */
  exists: z.boolean(),
  entries: z.record(
    z.string().min(1).max(1024),
    z.array(GitConfigValueSchema).min(1).max(GIT_CONFIG_SNAPSHOT_LIMITS.values),
  ),
});
export type GitConfigFileSnapshot = z.infer<typeof GitConfigFileSnapshotSchema>;

/**
 * Ảnh chụp cấu hình git áp cho worktree: `config` / `config.worktree` của repo chung và của gitdir worktree, của từng
 * submodule đã khởi tạo, config toàn cục và các file chúng include. `modulesDirs`: thư mục `modules/` của các gitdir,
 * file `config` mới xuất hiện ở đó (submodule agent tự khởi tạo) cũng bị so.
 *
 * Giá trị dễ chứa bí mật chỉ có băm (kèm `salt` ngẫu nhiên của mỗi ảnh chụp); giá trị khác là cấu hình thật trên máy dev
 * (đường dẫn, lệnh filter / sshCommand): chỉ lưu cục bộ trong `sessions.workspace_json`, không đưa vào log, audit
 * export hay gửi cho provider.
 */
export const GitConfigSnapshotSchema = z.strictObject({
  worktree: z.string().min(1).max(4096),
  /** 16 byte ngẫu nhiên (hex) mỗi lần chụp, nối trước giá trị khi băm. */
  salt: z.string().regex(/^[0-9a-f]{32}$/),
  files: z.array(GitConfigFileSnapshotSchema).max(GIT_CONFIG_SNAPSHOT_LIMITS.files),
  modulesDirs: z.array(z.string().min(1).max(4096)).max(GIT_CONFIG_SNAPSHOT_LIMITS.modulesDirs),
});
export type GitConfigSnapshot = z.infer<typeof GitConfigSnapshotSchema>;
