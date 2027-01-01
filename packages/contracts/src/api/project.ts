// Command / query phía project (F12 §6, F04 §6 `project.files`, F01 §6 badge). 02 §11.
import { z } from 'zod';
import { IdSchema, TimestampSchema } from '../common.ts';
import { EmptyInputSchema, OkOutputSchema, ProjectRefSchema, endpoint } from './endpoint.ts';
import { GuardTestInputSchema, GuardTestOutputSchema, ProjectConfigOutputSchema, ProjectSettingsPatchSchema, ProjectSettingsV2Schema } from './project-config.ts';
import { ProjectHealthSchema } from './session-views.ts';
import { OriginAddressesSchema } from '../origin-match.ts';
import { CheckNameSchema, CheckRunResultSchema, CHECK_LIMITS } from '../checks.ts';
import { ChecksFileViewSchema } from './checks-view.ts';
import { ChecksDraftRunSchema, checksDraftCommands, checksDraftQueries } from './checks-draft.ts';
import { CommitShaSchema, TrustCommandSchema, TrustInfoSchema, TrustStateSchema } from './trust.ts';
import { AidevBranchSchema, BranchUserSchema, CleanupBranchSchema, REMOTE_BRANCH_PR_STATES } from '../workspace.ts';

const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const count = z.number().int().nonnegative();
const PathSchema = z.string().min(1).max(4096);

export const ProjectNameSchema = z.string().trim().min(1).max(200);
export const BranchNameSchema = z.string().min(1).max(255);

/** `trust` của project (`projects.list`, `projects.health` — F12 R22). */
export const ProjectTrustSchema = z.strictObject({ state: TrustStateSchema });

/** Project như màn Projects hiển thị (F12 R22, R23 tab Tổng quan). */
export const ProjectSchema = z.strictObject({
  id: IdSchema,
  name: ProjectNameSchema,
  /** Đường dẫn gốc repo (Windows: có thể có khoảng trắng, Unicode — NFR-08). */
  path: PathSchema,
  createdAt: TimestampSchema,
  /** URL remote `origin` đã che thông tin đăng nhập; null = không có remote. */
  remote: z.string().max(2048).nullable(),
  /** Branch base mặc định (F12 R3); null = chưa xác định. */
  baseBranch: BranchNameSchema.nullable(),
  /**
   * Branch mặc định của `origin` khi khác `baseBranch`, chỉ có ở project được thêm lúc `origin` không trả lời (F12 R3, T-12-69): UI nhắc,
   * người dùng bấm mới đổi. Gửi `project.update.baseBranch` (branch này, hoặc giữ nguyên branch đang dùng) thì hết nhắc. Vắng = không có gì để nhắc.
   */
  suggestedBase: BranchNameSchema.optional(),
  /**
   * App còn phải hỏi lại `origin` về branch mặc định (F12 R3, T-12-69), nên `suggestedBase` có thể tới sau mà không có lệnh nào của người dùng.
   * Vắng = không chờ gì, UI không cần đọc lại.
   */
  baseUnconfirmed: z.literal(true).optional(),
  /**
   * Nơi lấy về hay nơi đẩy lên của `origin` lúc này khác địa chỉ project đã ghi nhận (F10 R5): PR bài học và xoá branch trên remote chờ người dùng xác nhận
   * bằng `project.confirmOrigin` (gửi lại đúng `now`). `kept` của project thêm trước khi app ghi nhận là địa chỉ chính lúc thêm. Vắng = khớp.
   */
  originToConfirm: z.strictObject({ kept: OriginAddressesSchema, now: OriginAddressesSchema }).optional(),
  lastFetchAt: TimestampSchema.nullable(),
  /** Danh tính git dùng cho commit (F12 R3c); null = thiếu. */
  identity: z.strictObject({ name: z.string().max(200), email: z.string().max(320) }).nullable(),
  /** Trạng thái tin cậy (F12 R2, R2b, R22): `untrusted` / `trusted` / `needs_retrust`. */
  trust: ProjectTrustSchema,
  health: ProjectHealthSchema,
  /** Cấu hình project Phase 2 (F12 plan §3); ghi bằng `project.update.settings` (merge-patch). */
  settings: ProjectSettingsV2Schema,
});
export type Project = z.infer<typeof ProjectSchema>;

export const ProjectListItemSchema = z.strictObject({ project: ProjectSchema, running: count, waiting: count });

export const REGISTER_WARNINGS = ['identity_missing', 'no_remote', 'no_remote_default_branch', 'lfs_missing', 'submodules', 'fetch_failed'] as const;

/** `project.fetch` lỗi (`conflict`, reason `fetch_failed`): `details.why` là một trong các giá trị này, `details.text` là dòng git báo (đã che secret). */
export const FETCH_FAILURES = ['login', 'access', 'no_branch', 'network', 'timeout', 'other'] as const;
export type FetchFailure = (typeof FETCH_FAILURES)[number];

/** Màn xác nhận khi thêm / tin cậy (F12 R2): cấu hình đọc từ commit cấu hình + toàn bộ lệnh + hash của tập lệnh. */
export const TrustReviewSchema = z.strictObject({
  configSha: z.string().regex(/^[0-9a-f]{40,64}$/).nullable(),
  files: z.array(z.string().max(260)).max(500),
  commands: z.array(TrustCommandSchema).max(500),
  commandsHash: sha256,
});

/**
 * `project.register` (F12 R1). Lỗi: không phải gốc repo → `invalid_input` reason `not_repo_root`, `details.repoRoot`
 * (AC-12-01); chưa có commit → reason `no_commits`; trùng → `conflict` reason `duplicate`.
 */
export const ProjectRegisterInputSchema = z.strictObject({ path: PathSchema, name: ProjectNameSchema.optional() });
export const ProjectRegisterOutputSchema = z.strictObject({
  project: ProjectSchema,
  warnings: z.array(z.enum(REGISTER_WARNINGS)).max(REGISTER_WARNINGS.length),
  trust: TrustReviewSchema,
});

/** `settings`: merge-patch (`null` = về theo app); sai ở trường nào → `invalid_input` kèm `details.field`. */
export const ProjectUpdateInputSchema = z.strictObject({
  projectId: IdSchema,
  name: ProjectNameSchema.optional(),
  baseBranch: BranchNameSchema.optional(),
  settings: ProjectSettingsPatchSchema.optional(),
});
/**
 * `project.trust` (F12 R2): gửi lại đúng `configSha` + `commandsHash` đã hiện trong `project.trustInfo`; lệch với commit
 * cấu hình hiện tại (lệnh đổi trong lúc xem) → `conflict`, không ghi đè `commandsHash` đã tin cậy.
 */
/** `configSha` null = `project.trustInfo` không đọc được commit cấu hình (gửi lại đúng giá trị đã nhận). */
export const ProjectTrustInputSchema = z.strictObject({ projectId: IdSchema, configSha: CommitShaSchema.nullable(), commandsHash: sha256 });
const ProjectOutputSchema = z.strictObject({ project: ProjectSchema });

/** `project.confirmOrigin` (F10 R5): `fetch`, `push` là đúng `originToConfirm.now` đã hiện. `origin` đã khác nữa → `conflict` (`origin_changed`), không ghi gì. */
export const ProjectConfirmOriginInputSchema = z.strictObject({ projectId: IdSchema, ...OriginAddressesSchema.shape });

/** Gợi ý `@` tối đa 50 mục (F04 §6). */
export const PROJECT_FILES_MAX = 50;

/**
 * `project.files` (F04 R4): đường dẫn tương đối (dấu `/`) bắt đầu bằng `prefix`, chỉ trong `readScope`;
 * đã bỏ file nhạy cảm (02 §7.3) và file bị `.gitignore`.
 */
export const ProjectFilesInputSchema = z.strictObject({
  projectId: IdSchema,
  prefix: z.string().max(1024).default(''),
  limit: z.number().int().min(1).max(PROJECT_FILES_MAX).default(PROJECT_FILES_MAX),
});
export const ProjectFilesOutputSchema = z.strictObject({
  items: z.array(z.strictObject({ path: z.string().min(1).max(1024), kind: z.enum(['file', 'dir']) })).max(PROJECT_FILES_MAX),
});

/**
 * `project.checks` (F08 §6, F12 R23 tab Checks): check khai báo trong `checks.yaml` ở commit cấu hình.
 * `problem`: `missing` = không có file, `invalid` = sai schema, `unsupported_major` = major lạ (bỏ qua file, 02 §3.9b).
 */
export const CHECKS_PROBLEMS = ['missing', 'invalid', 'unsupported_major'] as const;
export const ProjectChecksOutputSchema = z.strictObject({
  configSha: CommitShaSchema.nullable(),
  problem: z.enum(CHECKS_PROBLEMS).nullable(),
  /**
   * Câu lý do của `problem` để tab Checks hiện trường nào sai (vd `checks.unit.run: Required`), null khi `problem` null
   * (T-08-13). Tuỳ chọn để engine chưa trả trường này vẫn hợp lệ.
   */
  message: z.string().max(1000).nullable().optional(),
  ...ChecksFileViewSchema.shape,
  /** Thư mục repo đã có `.aidev/checks.yaml` (F08 R12). Tuỳ chọn như `message`. */
  inWorkdir: z.boolean().optional(),
  /** File đó, `checks.yaml` hay `checks.yml` (02 §3.9); vắng = không có, hay engine chưa điền. */
  workdirFile: z.string().min(1).max(260).optional(),
});

/**
 * `project.selfTestChecks` (F08 R7): chạy check trên HEAD của repo trong worktree tạm; bỏ `checks` = chạy tất cả.
 * `draft` (R15) = chạy thử cả bản nháp ở commit cấu hình; hash hoặc commit khác với bản đã xác nhận → `conflict`, không chạy gì.
 */
export const ProjectSelfTestChecksInputSchema = z
  .strictObject({
    projectId: IdSchema,
    checks: z.array(CheckNameSchema).min(1).max(CHECK_LIMITS.maxChecks).optional(),
    draft: ChecksDraftRunSchema.optional(),
  })
  .refine((i) => i.draft === undefined || i.checks === undefined, { message: 'draft_with_checks' });
export const ProjectSelfTestChecksOutputSchema = z.strictObject({
  /** Commit đã chạy: HEAD, hoặc commit cấu hình khi chạy thử bản nháp. */
  headSha: CommitShaSchema,
  /** Bị dừng (`project.cancelSelfTest`): check đang chạy là `cancelled`, check chưa chạy không có mặt. */
  results: z.array(CheckRunResultSchema).max(CHECK_LIMITS.maxChecks),
});

// ───────────────────────── Dọn dẹp (F10 R9, F12 R3d; Q-F10-2 Owner chốt 2026-12-17) ─────────────────────────

/** Giới hạn của API dọn dẹp: số ngày, số mục một lần trả / xoá. */
export const CLEANUP_LIMITS = { maxDays: 3650, maxItems: 500, maxDeleteBranches: 200 } as const;

const HALF_WORKTREE_STATES = ['session_ended', 'session_gone'] as const;
/** Phần của một mục dọn mà engine so lại trước khi gỡ. */
export const CleanupExpectedItemSchema = z.strictObject({
  sessionId: IdSchema,
  path: PathSchema,
  branch: AidevBranchSchema,
  endedAt: TimestampSchema,
  unfinished: z.enum(HALF_WORKTREE_STATES).optional(),
});
export type CleanupExpectedItem = z.infer<typeof CleanupExpectedItemSchema>;

/**
 * `project.cleanupWorktrees` (R9): worktree của session đã kết thúc quá `olderThanDays` ngày. `dryRun: true` chỉ liệt
 * kê (UI hỏi xác nhận), `false` → `worktree remove` trong khoá repo; không bao giờ xoá branch đã push. Kèm mọi thư mục tạo dở
 * (`unfinished`), không tính số ngày.
 */
export const ProjectCleanupWorktreesInputSchema = z.strictObject({
  projectId: IdSchema,
  olderThanDays: z.number().int().min(1).max(CLEANUP_LIMITS.maxDays),
  dryRun: z.boolean(),
  /** Đúng các mục người dùng đã xem ở lần `dryRun: true`: engine chỉ gỡ các mục này, mục nào khác đi thì trả `changed`. Vắng = mọi mục đủ điều kiện. */
  expected: z.array(CleanupExpectedItemSchema).max(CLEANUP_LIMITS.maxItems).optional(),
});
/**
 * Vì sao không gỡ thư mục tạo dở: `file` lạ hoặc bị sửa, `commit` mới trên branch, `repo` git bên trong, `branch_used` ở thư mục khác,
 * `not_folder` (đường dẫn là link hoặc file). `path` là chỗ của thứ đó: trong thư mục dở, riêng `branch_used` là đường dẫn đủ của thư mục kia.
 */
export const HALF_WORKTREE_FOREIGN_REASONS = ['file', 'commit', 'repo', 'branch_used', 'not_folder'] as const;
export const HalfWorktreeForeignSchema = z.strictObject({ reason: z.enum(HALF_WORKTREE_FOREIGN_REASONS), path: z.string().min(1).max(2000).optional() });
export type HalfWorktreeForeign = z.infer<typeof HalfWorktreeForeignSchema>;
export const CleanupWorktreeItemSchema = z.strictObject({
  sessionId: IdSchema,
  path: PathSchema,
  branch: AidevBranchSchema,
  /** Lúc session kết thúc; `unfinished: 'session_gone'` thì là lúc bắt đầu tạo thư mục. */
  endedAt: TimestampSchema,
  /** Thư mục tạo dở vì app dừng khi `git` đang tạo, agent chưa chạy trong đó: session đã kết thúc, hoặc không còn trong dữ liệu. */
  unfinished: z.enum(HALF_WORKTREE_STATES).optional(),
  /** Mục `unfinished` không gỡ vì có thứ không phải do lần tạo đó sinh ra. */
  foreign: HalfWorktreeForeignSchema.optional(),
  /** Mục trong `expected` không còn đúng như lúc xem (session chạy lại, đã gỡ ở nơi khác): không gỡ. */
  changed: z.literal(true).optional(),
  /** Dung lượng đo được lúc liệt kê; null = không đo được (thư mục đã mất). */
  sizeBytes: count.nullable(),
  /** `dryRun` → luôn false; ngược lại true khi đã gỡ, false kèm `error` khi gỡ lỗi. */
  removed: z.boolean(),
  error: z.string().max(2000).optional(),
});
export const ProjectCleanupWorktreesOutputSchema = z.strictObject({
  dryRun: z.boolean(),
  /** Tối đa 500 mục (cũ nhất trước); lần `dryRun: false` chỉ gỡ đúng các mục trả về, phần còn lại chờ lần sau. */
  items: z.array(CleanupWorktreeItemSchema).max(CLEANUP_LIMITS.maxItems),
  /** Còn worktree đủ điều kiện ngoài `items` (cắt ở 500). */
  truncated: z.boolean(),
});

/**
 * N ngày mặc định của "không PR + session kết thúc > N ngày" (R9) khi `project.remoteBranches` /
 * `project.deleteRemoteBranches` không gửi `olderThanDays`.
 */
export const CLEANUP_DEFAULT_DAYS = 30;

/**
 * `project.remoteBranches` (R9): chỉ `aidev/<user>/*` của chính dev, kèm trạng thái PR (qua `gh`) và session nếu biết.
 * Handler lọc theo `isOwnCleanupBranch`: branch lạ trong namespace (vd `aidev/<user>/wip`) không hiện, không xoá qua app.
 * Chỉ trả branch được chọn để xoá: PR `merged` / `closed`, hoặc `none` và session đã kết thúc quá `olderThanDays` ngày
 * (mặc định `CLEANUP_DEFAULT_DAYS`); PR `open` / `unknown` không hiện. Branch của PR bài học chỉ hiện khi PR `merged`.
 */
export const ProjectRemoteBranchesInputSchema = z.strictObject({
  projectId: IdSchema,
  olderThanDays: z.number().int().min(1).max(CLEANUP_LIMITS.maxDays).optional(),
});
export const RemoteBranchViewSchema = z.strictObject({
  branch: CleanupBranchSchema,
  sha: CommitShaSchema,
  pr: z.enum(REMOTE_BRANCH_PR_STATES),
  sessionId: IdSchema.nullable(),
  /** Session đã kết thúc lúc nào; null = chưa kết thúc hoặc không biết session. */
  sessionEndedAt: TimestampSchema.nullable(),
});
export const ProjectRemoteBranchesOutputSchema = z.strictObject({
  /** Namespace của dev (F10 R1). */
  user: BranchUserSchema,
  items: z.array(RemoteBranchViewSchema).max(CLEANUP_LIMITS.maxItems),
  /** Còn branch ngoài `items` (cắt ở 500). */
  truncated: z.boolean(),
});

/**
 * `project.deleteRemoteBranches` (R9): branch ngoài `aidev/<user>/` → `namespace_violation`, không xoá gì. Engine kiểm lại,
 * không tin UI: branch không còn đủ điều kiện R9 (như `project.remoteBranches`) vào `failed` với mã trong
 * `REMOTE_BRANCH_DELETE_ERRORS`, không xoá. `expectedShas` (branch → `sha` đã hiện cho dev): remote đã ở sha khác →
 * `branch_moved`, không xoá; adapter xoá bằng `--force-with-lease` nên branch tiến sau lần kiểm cuối cũng không bị xoá.
 */
export const ProjectDeleteRemoteBranchesInputSchema = z
  .strictObject({
    projectId: IdSchema,
    branches: z.array(CleanupBranchSchema).min(1).max(CLEANUP_LIMITS.maxDeleteBranches),
    expectedShas: z.record(CleanupBranchSchema, CommitShaSchema).optional(),
    olderThanDays: z.number().int().min(1).max(CLEANUP_LIMITS.maxDays).optional(),
  })
  .refine((v) => v.expectedShas === undefined || Object.keys(v.expectedShas).every((b) => v.branches.includes(b)), {
    message: 'expectedShas: khoá phải thuộc branches',
    path: ['expectedShas'],
  });
export const ProjectDeleteRemoteBranchesOutputSchema = z.strictObject({
  deleted: z.array(CleanupBranchSchema).max(CLEANUP_LIMITS.maxDeleteBranches),
  failed: z.array(z.strictObject({ branch: CleanupBranchSchema, error: z.string().max(2000) })).max(CLEANUP_LIMITS.maxDeleteBranches),
});

// ───────────────────────── Dung lượng (F12 R3d, T-12-32) ─────────────────────────

/**
 * `project.diskUsage` (R3d): dung lượng worktree của các session thuộc project và thư mục cache dùng chung
 * `<AIDEV_HOME>/cache/<projectId>/` (F08 R1b). Trả ngay, không chờ đo: engine đo nền (có trần số mục và thời gian, không
 * theo symlink / junction) và giữ kết quả lần đo gần nhất; chưa có hoặc đã cũ thì bắt đầu đo và trả `measuring` kèm số cũ
 * (nếu có), UI gọi lại sau. `refresh: true` đo lại ngay cả khi số còn mới (đang đo thì không đo thêm).
 */
export const ProjectDiskUsageInputSchema = z.strictObject({ projectId: IdSchema, refresh: z.boolean().optional() });
export const DiskUsagePartSchema = z.strictObject({
  bytes: count,
  /** Số file đã cộng. */
  files: count,
  /** false = dừng ở trần đo hoặc có thư mục không đọc được: `bytes` là số tối thiểu. */
  complete: z.boolean(),
});
export const DISK_USAGE_STATES = ['measuring', 'ready', 'failed'] as const;
export const ProjectDiskUsageOutputSchema = z.strictObject({
  /** `measuring` = đang đo nền; `ready` = có số của lần đo gần nhất; `failed` = lần đo gần nhất lỗi (số, nếu có, là của lần trước). */
  state: z.enum(DISK_USAGE_STATES),
  /** Lúc đo xong lần gần nhất có số; null = chưa có. */
  measuredAt: TimestampSchema.nullable(),
  /** Worktree còn trên đĩa của session thuộc project (`count` thư mục); null = chưa có số. */
  worktrees: DiskUsagePartSchema.extend({ count }).nullable(),
  /** Thư mục cache dùng chung của project (chưa có thư mục → 0); null = chưa có số. */
  cache: DiskUsagePartSchema.nullable(),
});

export const projectCommands = {
  'project.register': endpoint(ProjectRegisterInputSchema, ProjectRegisterOutputSchema),
  'project.update': endpoint(ProjectUpdateInputSchema, ProjectOutputSchema),
  'project.remove': endpoint(ProjectRefSchema, OkOutputSchema),
  'project.trust': endpoint(ProjectTrustInputSchema, ProjectOutputSchema),
  'project.fetch': endpoint(ProjectRefSchema, ProjectOutputSchema),
  'project.confirmOrigin': endpoint(ProjectConfirmOriginInputSchema, ProjectOutputSchema),
  'project.selfTestChecks': endpoint(ProjectSelfTestChecksInputSchema, ProjectSelfTestChecksOutputSchema),
  'project.cleanupWorktrees': endpoint(ProjectCleanupWorktreesInputSchema, ProjectCleanupWorktreesOutputSchema),
  'project.deleteRemoteBranches': endpoint(ProjectDeleteRemoteBranchesInputSchema, ProjectDeleteRemoteBranchesOutputSchema),
  /** F12 R17 "Thử guard" (Q3 của plan F12): chạy lệnh guard của người dùng nên là command; không ghi event. */
  'guard.test': endpoint(GuardTestInputSchema, GuardTestOutputSchema),
  ...checksDraftCommands,
} as const;

export const projectQueries = {
  'projects.list': endpoint(EmptyInputSchema, z.strictObject({ items: z.array(ProjectListItemSchema).max(500) })),
  'projects.health': endpoint(
    z.strictObject({ projectId: IdSchema.optional() }),
    z.strictObject({ items: z.array(z.strictObject({ projectId: IdSchema, health: ProjectHealthSchema, trust: ProjectTrustSchema, originToConfirm: ProjectSchema.shape.originToConfirm })).max(500) }),
  ),
  'project.files': endpoint(ProjectFilesInputSchema, ProjectFilesOutputSchema),
  /** F12 R2: màn tin cậy (lúc thêm và từ tab Tổng quan) — chỉ gọi khi mở màn đó. */
  'project.trustInfo': endpoint(ProjectRefSchema, TrustInfoSchema),
  'project.checks': endpoint(ProjectRefSchema, ProjectChecksOutputSchema),
  ...checksDraftQueries,
  /** F10 R9: đọc remote qua `ls-remote` và `gh` — chỉ gọi khi mở mục "Dọn branch trên remote". */
  'project.remoteBranches': endpoint(ProjectRemoteBranchesInputSchema, ProjectRemoteBranchesOutputSchema),
  /** Cấu hình `.aidev/` đã hợp với bản nhóm (Q3 của plan F12): tab Ràng buộc nhóm, Bảo mật, Agent. */
  'project.config': endpoint(ProjectRefSchema, ProjectConfigOutputSchema),
  /** F12 R3d: trả ngay số đã biết / `measuring`, đo nền có trần — tab Repo lớn gọi khi mở tab. */
  'project.diskUsage': endpoint(ProjectDiskUsageInputSchema, ProjectDiskUsageOutputSchema),
} as const;
