// Schema `gitDir` đã ghim và ảnh chụp cấu hình git của worktree session (review #225, #232), lưu ở
// `sessions.workspace_json`. Port dùng chúng ở `workspace-pin.ts`.
import { z } from 'zod';
import { redactSecrets } from './redact.ts';

/** Gitdir tuyệt đối của worktree (`<repo>/.git/worktrees/<id>`), đọc từ repo chính lúc tạo, không từ file `.git` trong cây. */
export const GitDirSchema = z.string().min(1).max(4096);

/** `keys`: số khoá nguy hiểm tối đa trong một file (review #234); `changes`: số thay đổi tối đa trong một kết quả so. */
export const GIT_CONFIG_SNAPSHOT_LIMITS = { files: 256, modulesDirs: 64, keys: 512, values: 64, value: 8192, changes: 512 } as const;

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

/**
 * Giá trị của `key` chỉ được lưu dạng băm (Owner 2026-12-17, review #234). So không phân biệt hoa thường (fail-closed,
 * review #245): git coi tên section và tên biến không phân biệt hoa thường (`Remote.Origin.URL` = `remote.Origin.url`),
 * còn subsection khớp bằng `.+` nên chuẩn hoá cả khoá về chữ thường không làm sót khoá nào.
 */
export function isSecretGitConfigKey(key: string): boolean {
  const k = key.toLowerCase();
  return GIT_CONFIG_SECRET_KEY_PATTERNS.some((re) => re.test(k));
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
  entries: z
    .record(z.string().min(1).max(1024), z.array(GitConfigValueSchema).min(1).max(GIT_CONFIG_SNAPSHOT_LIMITS.values))
    .refine((e) => Object.keys(e).length <= GIT_CONFIG_SNAPSHOT_LIMITS.keys, { message: 'too_many_keys' }),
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

// ───────────────────────── Kết quả so sau bước agent (review #234) ─────────────────────────

/**
 * Loại thay đổi: `added` / `changed` / `removed` = một khoá; `file` = cả file (có lúc chụp mà nay bị xoá hoặc git không
 * đọc được, hoặc file `config` mới xuất hiện trong `modules/`); `commondir` = file `commondir` của gitdir bị sửa.
 */
export const GIT_CONFIG_CHANGE_KINDS = ['added', 'changed', 'removed', 'file', 'commondir'] as const;
export const GitConfigChangeKindSchema = z.enum(GIT_CONFIG_CHANGE_KINDS);
export type GitConfigChangeKind = z.infer<typeof GitConfigChangeKindSchema>;

/**
 * Một thay đổi tìm thấy khi so với ảnh chụp, để màn duyệt cho dev xem trước khi chọn chạy tiếp hay huỷ.
 * `key`: như trong ảnh chụp (subsection URL đã băm); `''` với `file`, `commondir` với `commondir`.
 * `values`: giá trị mới, chỉ với `added` / `changed` của khoá không dễ chứa bí mật (`isSecretGitConfigKey`), vì dev cần
 * thấy agent đặt lệnh gì (vd `filter.x.clean`); khoá bí mật không bao giờ có `values`.
 * `restored`: engine đã đặt lại như lúc chụp. Chỉ có thể với `scope: 'repo'`; không bao giờ với `changed` / `removed`
 * của khoá chỉ lưu băm (không có giá trị cũ để đặt lại), trừ khi có `fromMemory`, và với `kind: 'file'` (không lưu nội dung file: file mất, hoặc file
 * `config` mới trong `modules/`, chỉ được báo, dev tự xử lý; review #245).
 * `fromMemory`: giá trị cũ của khoá dễ chứa bí mật đã được trả lại từ bản app giữ trong bộ nhớ lúc lệnh check chạy (F10 R2b).
 */
export const GitConfigChangeSchema = z
  .strictObject({
    file: z.string().min(1).max(4096),
    scope: z.enum(['repo', 'global']),
    kind: GitConfigChangeKindSchema,
    key: z.string().max(1024),
    values: z.array(z.string().max(GIT_CONFIG_SNAPSHOT_LIMITS.value)).min(1).max(GIT_CONFIG_SNAPSHOT_LIMITS.values).optional(),
    restored: z.boolean(),
    fromMemory: z.literal(true).optional(),
  })
  .refine((c) => (c.kind === 'file' ? c.key === '' : c.kind === 'commondir' ? c.key === 'commondir' : c.key !== ''), {
    message: 'key_mismatch', path: ['key'],
  })
  .refine((c) => c.values === undefined || ((c.kind === 'added' || c.kind === 'changed') && !isSecretGitConfigKey(c.key)), {
    message: 'values_not_allowed', path: ['values'],
  })
  .refine((c) => !(c.restored && c.scope === 'global'), { message: 'global_not_restored', path: ['restored'] })
  .refine((c) => !(c.restored && c.fromMemory === undefined && (c.kind === 'changed' || c.kind === 'removed') && isSecretGitConfigKey(c.key)), {
    message: 'hashed_not_restored', path: ['restored'],
  })
  .refine((c) => !(c.restored && c.kind === 'file'), { message: 'file_not_restored', path: ['restored'] });
export type GitConfigChange = z.infer<typeof GitConfigChangeSchema>;

/**
 * Kết quả `enforceConfig`: `changes` rỗng = không có gì đổi, bước chạy tiếp. Có thay đổi → lõi cho bước fail
 * (`workspace_error`, lý do `git_config_changed`) và lưu kết quả này ở `step_runs.output_json` của step run đó, khoá
 * `gitConfig`, cạnh `gitConfigError` (`GitConfigFailureOutputSchema`). `truncated`: có hơn
 * `GIT_CONFIG_SNAPSHOT_LIMITS.changes` thay đổi, chỉ giữ chừng đó mục đầu. `droppedOrigin` (lệnh check): địa chỉ của `origin` lúc đó mà app vừa bỏ,
 * không có thông tin đăng nhập, để người dùng đặt lại nếu chính họ đổi.
 */
export const GitConfigEnforceResultSchema = z.strictObject({
  changes: z.array(GitConfigChangeSchema).max(GIT_CONFIG_SNAPSHOT_LIMITS.changes),
  truncated: z.boolean().optional(),
  droppedOrigin: z.array(z.string().min(1).max(2000)).min(1).max(8).optional(),
});
export type GitConfigEnforceResult = z.infer<typeof GitConfigEnforceResultSchema>;

// ───────────────────────── Lỗi cấu hình git trong output của step run (T-10-08, F10 R2b) ─────────────────────────

/**
 * Vì sao bước dừng vì cấu hình git: `git_config_changed` = so được và có thay đổi (kết quả ở `gitConfig`);
 * `git_config_unchecked` = không chụp / so được (git lỗi, `commondir` sai, vượt trần của ảnh chụp như hơn
 * `GIT_CONFIG_SNAPSHOT_LIMITS.keys` khoá nguy hiểm trong một file: fail-closed, không chạy lượt agent).
 */
export const GIT_CONFIG_ERROR_CAUSES = ['git_config_changed', 'git_config_unchecked'] as const;
export const GitConfigErrorCauseSchema = z.enum(GIT_CONFIG_ERROR_CAUSES);
export type GitConfigErrorCause = z.infer<typeof GitConfigErrorCauseSchema>;

/** Trần độ dài (ký tự UTF-16, như `String#slice`) của `message`; lõi cắt thông báo về chừng này trước khi ghi. */
export const GIT_CONFIG_ERROR_MESSAGE_MAX = 4000;

/**
 * Lỗi cấu hình git của bước, `step_runs.output_json` khoá `gitConfigError`. `message`: mô tả cho dev (khoá đã che
 * subsection URL, không có giá trị bí mật), không rỗng.
 */
export const GitConfigErrorSchema = z.strictObject({
  cause: GitConfigErrorCauseSchema,
  message: z.string().min(1).max(GIT_CONFIG_ERROR_MESSAGE_MAX),
});
export type GitConfigError = z.infer<typeof GitConfigErrorSchema>;

/**
 * Phần `step_runs.output_json` của bước `failed: workspace_error` vì cấu hình git (gộp với output một phần của bước;
 * các khoá khác của output bị bỏ qua khi parse). `gitConfigError` luôn có; `gitConfig` = kết quả so, bắt buộc và có ít
 * nhất một thay đổi khi `cause = git_config_changed`. Với `git_config_unchecked` thì không có kết quả so mới; bước hội
 * thoại gộp vào output cũ nên có thể còn `gitConfig` của lần dừng trước, schema không cấm.
 */
export const GitConfigFailureOutputSchema = z
  .object({ gitConfig: GitConfigEnforceResultSchema.optional(), gitConfigError: GitConfigErrorSchema })
  .refine((o) => o.gitConfigError.cause !== 'git_config_changed' || (o.gitConfig !== undefined && o.gitConfig.changes.length > 0), {
    message: 'changed_without_result', path: ['gitConfig'],
  });
export type GitConfigFailureOutput = z.infer<typeof GitConfigFailureOutputSchema>;

/** Trần của kết quả trả qua API (`session.gitConfigFailure`): kết quả lưu trong DB có thể lớn hơn nhiều (512 thay đổi × 64 giá trị). */
export const GIT_CONFIG_FAILURE_VIEW_LIMITS = { changes: 100, valueChars: 2000, totalValueChars: 65_536 } as const;

/**
 * Rút `GitConfigFailureOutput` đã lưu về cỡ trả được qua API. Quá 100 thay đổi → giữ các mục đầu, `gitConfig.truncated`.
 * `values` và `message` qua bộ che secret rồi cắt; `valuesTruncated` = có giá trị bị cắt ngắn hoặc bị bỏ vì hết trần.
 * `git_config_unchecked` không kèm `gitConfig`: nếu có thì đó là kết quả của lần dừng trước.
 */
export function gitConfigFailureView(o: GitConfigFailureOutput): { failure: GitConfigFailureOutput; valuesTruncated: boolean } {
  const L = GIT_CONFIG_FAILURE_VIEW_LIMITS;
  const { cause } = o.gitConfigError;
  const gitConfigError = { cause, message: redactSecrets(o.gitConfigError.message).slice(0, GIT_CONFIG_ERROR_MESSAGE_MAX) };
  if (cause === 'git_config_unchecked' || o.gitConfig === undefined) return { failure: { gitConfigError }, valuesTruncated: false };
  let room: number = L.totalValueChars;
  let valuesTruncated = false;
  const changes = o.gitConfig.changes.slice(0, L.changes).map(({ values, ...c }): GitConfigChange => {
    const kept: string[] = [];
    for (const value of values ?? []) {
      const clean = redactSecrets(value);
      const cut = clean.slice(0, L.valueChars);
      if (cut.length > room) {
        valuesTruncated = true;
        break;
      }
      if (cut.length < clean.length) valuesTruncated = true;
      room -= cut.length;
      kept.push(cut);
    }
    return kept.length > 0 ? { ...c, values: kept } : c;
  });
  const truncated = o.gitConfig.truncated === true || o.gitConfig.changes.length > L.changes;
  const droppedOrigin = o.gitConfig.droppedOrigin?.map(redactSecrets);
  return { failure: { gitConfig: { changes, ...(truncated ? { truncated } : {}), ...(droppedOrigin ? { droppedOrigin } : {}) }, gitConfigError }, valuesTruncated };
}
