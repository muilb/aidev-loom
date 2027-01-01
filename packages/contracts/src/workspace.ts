// Contract F10 phía engine: workspace git của session (`sessions.workspace_json`, F10 §6), port `Workspace` mở rộng
// (cài đặt ở `adapters/git`, T-10-02 … T-10-06), `with` / output của step `git.commit`, `git.pr`, payload event (F13 R1).
// Chỉ type + schema + hàm thuần; vòng đời workspace ở lõi, tiền kiểm ở `service-project` (plan F10 §1).
import { z } from 'zod';
import { CommitShaSchema } from './api/trust.ts';
import { PrUrlInputSchema } from './board/card.ts';
import { type AbortSignalLike, IdSchema } from './common.ts';
import { EventOmittedSchema } from './event-payloads.ts';
import { utf8Bytes } from './memory.ts';
import type { Workspace } from './process.ts';
import { GitConfigSnapshotSchema, GitDirSchema } from './git-config-snapshot.ts';

/** Tên branch base (không có `refs/heads/`), như `main`, `release/1.2`. */
export const BaseBranchSchema = z.string().min(1).max(255);

// ───────────────────────── Tên branch và namespace (R1, R7) ─────────────────────────

/** Giới hạn của R1: namespace `<user>` ≤ 20 ký tự, `slug` của tiêu đề ≤ 40 ký tự. */
export const BRANCH_LIMITS = { user: 20, slug: 40 } as const;
const slugPart = (max: number) => z.string().regex(new RegExp(`^[a-z0-9](?:[a-z0-9-]{0,${max - 2}}[a-z0-9])?$`));
/**
 * Tên thiết bị của Windows (`con`, `nul`, `com1`…): git trên Windows không tạo được thư mục ref
 * `refs/heads/aidev/<tên>/`, nên không dùng làm namespace. Slug tiêu đề luôn có tiền tố `<seq>-` nên không bị.
 */
export const WINDOWS_RESERVED_NAME_RE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/;
export const isWindowsReservedName = (name: string): boolean => WINDOWS_RESERVED_NAME_RE.test(name);
/** Namespace của dev (R1): đã slug hoá, ≤ 20 ký tự, không trùng tên thiết bị Windows. */
export const BranchUserSchema = slugPart(BRANCH_LIMITS.user).refine((v) => !isWindowsReservedName(v), {
  message: 'Tên thiết bị Windows (con, nul, com1…) không dùng được làm namespace',
});

/**
 * Slug hoá theo R1 (dùng chung cho `slug` tiêu đề, namespace `<user>` và gợi ý ở F12 R3c): bỏ dấu tiếng Việt
 * (`đ` → `d`), chữ thường, ký tự ngoài `[a-z0-9]` thành `-`, gộp `-` liền nhau, bỏ `-` ở hai đầu, cắt ≤ `max` ký tự.
 * Không còn ký tự nào (ví dụ toàn tiếng Nhật) → chuỗi rỗng; người gọi chọn giá trị thay thế.
 */
export function slugify(text: string, max: number): string {
  const s = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s.slice(0, Math.max(0, max)).replace(/-+$/, '');
}

/** Gợi ý namespace `<user>` từ chuỗi người dùng nhập (AC-12-32: `Lê Bá Mùi` → `le-ba-mui`); null = không gợi ý được. */
export function suggestNamespace(text: string): string | null {
  const s = slugify(text, BRANCH_LIMITS.user);
  return s === '' || isWindowsReservedName(s) ? null : s;
}

/** Branch của session: `aidev/<user>/<seq>-<slug>` với hậu tố chống trùng `-2`, `-3`… (R1). */
export const AIDEV_BRANCH_RE = /^aidev\/([a-z0-9](?:[a-z0-9-]{0,18}[a-z0-9])?)\/([1-9][0-9]*)-([a-z0-9-]{1,60})$/;
export const AidevBranchSchema = z.string().regex(AIDEV_BRANCH_RE);

/** Tiền tố ref được push của dev (R7): chỉ `refs/heads/aidev/<user>/…` của chính dev. */
export function ownBranchPrefix(user: string): string {
  return `aidev/${user}/`;
}

/** Branch (không có `refs/heads/`) thuộc namespace của `user` và đúng dạng R1 (R7). Thuần, adapter kiểm thêm khi push. */
export function isOwnBranch(branch: string, user: string): boolean {
  const m = AIDEV_BRANCH_RE.exec(branch);
  return m !== null && m[1] === user;
}

// ───────────────────────── `sessions.workspace_json` (F10 §6) ─────────────────────────

/** `baseRef`: `origin/<baseBranch>` (mặc định, sau fetch) hoặc `<baseBranch>` (base local, R1). */
const BaseRefSchema = z.string().min(1).max(263);
/** Thư mục cone mode (R1d). */
const SparseSchema = z.array(z.string().min(1).max(500)).min(1).max(200);

export const WorkspaceInfoSchema = z.strictObject({
  path: z.string().min(1),
  /**
   * Gitdir đã ghim, đọc từ repo chính lúc tạo worktree; mọi lệnh git trên worktree chạy với nó (`workspace-pin.ts`).
   * Vắng ở session tạo trước khi có trường này: lõi lấy lại bằng cách đọc `<common>/worktrees/` của repo chính khi chưa
   * có bước agent nào đang chạy, lưu lại, rồi mới cho bước agent tiếp theo chạy.
   */
  gitDir: GitDirSchema.optional(),
  /** Khoá cấu hình git nguy hiểm chụp ngay trước bước agent gần nhất; so lại sau bước đó. Vắng như `gitDir`. Chỉ lưu cục bộ. */
  gitConfig: GitConfigSnapshotSchema.optional(),
  branch: AidevBranchSchema,
  baseSha: CommitShaSchema,
  baseBranch: BaseBranchSchema,
  baseRef: BaseRefSchema,
  /** Lần fetch base thành công gần nhất (R1c); vắng khi base local. */
  fetchedAt: z.number().int().nonnegative().optional(),
  /** Fetch lần này lỗi, dùng `origin/<b>` đã có: "base có thể cũ" (R1c, F03). */
  fetchStale: z.boolean().optional(),
  /** Commit của bản cấu hình nhóm khi khác commit cấu hình (02 §3.9). */
  teamConfigSha: CommitShaSchema.optional(),
  /** Thư mục cone mode (R1d). */
  sparse: SparseSchema.optional(),
  lfs: z.boolean(),
  submodules: z.boolean(),
});
export type WorkspaceInfo = z.infer<typeof WorkspaceInfoSchema>;

// ───────────────────────── `sessions.workspace_pin_json` (F10 R1, §6) ─────────────────────────

/** PR được sửa tiếp (R8b): link, branch của PR, commit mà session tách ra. */
export const PrContinuesSchema = z.strictObject({ prUrl: PrUrlInputSchema, branch: AidevBranchSchema, sha: CommitShaSchema });
export type PrContinues = z.infer<typeof PrContinuesSchema>;

/** PR mà session bắt đầu từ đó (R17, R18). `configSha`: commit cấu hình, lấy ở branch base của project, không bao giờ từ PR. */
export const PrStartSchema = z.strictObject({
  prUrl: PrUrlInputSchema,
  number: z.number().int().positive(),
  headSha: CommitShaSchema,
  targetBranch: BaseBranchSchema,
  fork: z.boolean(),
  configSha: CommitShaSchema,
  /** Thẻ mà session mở từ đó (F17 R21b): chỉ mã thẻ, để "Chạy lại" đọc lại thẻ từ trạm. */
  cardId: IdSchema.optional(),
});
export type PrStart = z.infer<typeof PrStartSchema>;

/**
 * Workspace chốt lúc tạo session (F10 R1, Owner chốt 2026-12-18, T-10-08): tiền kiểm của `service-project` chốt base
 * (fetch gộp R1c), namespace và `git lfs`; lõi lưu ở `sessions.workspace_pin_json` cùng transaction tạo session, rồi tạo
 * worktree từ đúng `baseSha` này khi session `running` lần đầu và ghi `workspace_json` (chỉ ghi khi worktree đã tạo:
 * có `workspace_json` nghĩa là có worktree). Chưa có worktree nên không có `path`, `branch`, `gitDir`, `gitConfig`.
 * `baseSha` cũng là commit cấu hình của session (02 §3.9), trừ khi có `fromPr`: đọc qua {@link pinConfigSha}.
 */
export const WorkspacePinSchema = z.strictObject({
  /** Namespace `<user>` của dev (R1), đã kiểm lúc tạo. */
  user: BranchUserSchema,
  baseSha: CommitShaSchema,
  baseBranch: BaseBranchSchema,
  baseRef: BaseRefSchema,
  /** Lần fetch base thành công gần nhất (R1c); vắng khi base local. */
  fetchedAt: z.number().int().nonnegative().optional(),
  /** Fetch lần này lỗi, dùng `origin/<b>` đã có (R1c); vắng = fetch được hoặc base local. */
  fetchStale: z.literal(true).optional(),
  /** Base dùng LFS (đã kiểm có `git lfs`). */
  lfs: z.boolean(),
  submodules: z.boolean(),
  /** Thư mục cone mode của project lúc tạo (R1d). */
  sparse: SparseSchema.optional(),
  /**
   * Base là branch base mặc định của project theo remote, vừa fetch: trạng thái tin cậy của project đọc ở chính commit
   * này. `false`: base khác (base local, branch khác base mặc định).
   */
  projectBase: z.boolean(),
  /** Session sửa tiếp một PR đang review (R8b): nơi đẩy lên và commit cuối phải còn đúng lúc đẩy. Vắng = branch riêng của session. */
  continues: PrContinuesSchema.optional(),
  /** Session bắt đầu từ một PR: worktree ở `fromPr.headSha`, `baseSha` là điểm rẽ của PR (R18). Session loại này không đẩy gì (R20). */
  fromPr: PrStartSchema.optional(),
}).refine((p) => p.fromPr === undefined || p.continues === undefined, { message: 'from_pr_never_pushes', path: ['fromPr'] });
export type WorkspacePin = z.infer<typeof WorkspacePinSchema>;

/** Commit cấu hình của session (02 §3.9): nơi duy nhất chọn giữa điểm rẽ của PR và branch base của project. */
export const pinConfigSha = (pin: Pick<WorkspacePin, 'baseSha' | 'fromPr'>): string => pin.fromPr?.configSha ?? pin.baseSha;

/** Commit mà worktree của session bắt đầu từ đó: commit cuối của PR, hoặc base. */
export const pinStartSha = (pin: Pick<WorkspacePin, 'baseSha' | 'fromPr'>): string => pin.fromPr?.headSha ?? pin.baseSha;

/**
 * Base đã tiến so với `baseSha` (R5b): số commit mới và file xung đột theo `merge-tree`. Adapter cắt danh sách
 * file xung đột ở {@link BASE_CONFLICT_FILES_MAX} file đầu (cùng giới hạn cho payload `base_conflict.files`); `omitted` là số file
 * ngoài phần đó (T-12-77, bản ghi cũ không có).
 */
export const BASE_CONFLICT_FILES_MAX = 500;
export const BaseStatusSchema = z.strictObject({
  aheadBy: z.number().int().positive(),
  conflicts: z.array(z.string().min(1)).max(BASE_CONFLICT_FILES_MAX),
  omitted: EventOmittedSchema.optional(),
});
export type BaseStatus = z.infer<typeof BaseStatusSchema>;

// ───────────────────────── Step `git.commit`, `git.pr` (02 §4, F10 §6) ─────────────────────────

/** `with` của `git.commit` (R4): `message` là template (02 §3.5), ví dụ `"{{session.title}}"`. */
export const GitCommitWithSchema = z.strictObject({ message: z.string().min(1).max(4000) });
export type GitCommitWith = z.infer<typeof GitCommitWithSchema>;
/** Output `git.commit`: không có thay đổi → `sha: null`, `empty: true`, step vẫn `passed` (R4). */
export const GitCommitOutputSchema = z
  .strictObject({ sha: CommitShaSchema.nullable(), empty: z.boolean() })
  .refine((o) => (o.sha === null) === o.empty, { message: 'empty_iff_no_sha' });
export type GitCommitOutput = z.infer<typeof GitCommitOutputSchema>;

/** `with` của `git.pr`: rỗng; vắng `with` trong YAML = `{}`. */
export const GitPrWithSchema = z.strictObject({});
export type GitPrWith = z.infer<typeof GitPrWithSchema>;

/** Kết quả PR (R6): `pr` qua `gh`, `compare` = link compare của remote, `local` = không có remote, không push. */
export const PR_KINDS = ['pr', 'compare', 'local'] as const;
export const PrKindSchema = z.enum(PR_KINDS);
export type PrKind = z.infer<typeof PrKindSchema>;
/** Cách đã cho ra kết quả (F10 R6): `gh`, lệnh của project, hoặc link mở trang tạo PR. */
export const PR_VIAS = ['gh', 'command', 'link'] as const;
/** Đã thử `gh` hoặc lệnh của project mà không ra PR; không có `gh` thì không phải lỗi, không ghi. */
export const PR_FALLBACK_REASONS = ['gh_failed', 'command_failed', 'command_no_url', 'command_timeout', 'untrusted_command'] as const;
/** Đếm theo byte UTF-8. Rộng hơn trần của host (64 KB nội dung ở GitHub): output không được làm hỏng bước sau khi đã push. */
export const PR_CONTENT_LIMITS = { title: 4096, body: 256 * 1024, stderrTail: 2048 } as const;
const utf8Max = (max: number) => z.string().max(max).refine((s) => utf8Bytes(s) <= max, { message: 'too_many_bytes' });
const prVia = z.enum(PR_VIAS);
const prFallbackReason = z.enum(PR_FALLBACK_REASONS);

/** Nội dung PR để người dùng dán vào trang của host (F10 R6d), đã che secret (INV-12). */
export const PrContentSchema = z.strictObject({ title: utf8Max(PR_CONTENT_LIMITS.title), body: utf8Max(PR_CONTENT_LIMITS.body) });
export type PrContent = z.infer<typeof PrContentSchema>;
/** 2 KB cuối của stderr, đã che secret; chỉ khi lệnh của project đã chạy mà lỗi. */
const commandStderrTail = utf8Max(PR_CONTENT_LIMITS.stderrTail).optional();
/** Tên biến ở `pr.env` mà máy chưa có lúc lệnh của project lỗi (T-10-52). */
const missingEnv = z.array(z.string().min(1).max(100)).min(1).max(10).optional();
/** Trả lời của `session.prContent`: nội dung để sao chép, kèm phần cuối stderr để bấm xem (F10 §5). */
export const PrContentViewSchema = PrContentSchema.extend({ commandStderrTail });
export type PrContentView = z.infer<typeof PrContentViewSchema>;

/** Output `git.pr` = `step_runs.output_json` (F10 §6). `pushedSha` = `checkedSha` (INV-06); `local` = sha của branch local. */
export const GitPrOutputSchema = z
  .strictObject({
    kind: PrKindSchema,
    url: z.string().url().max(2000).optional(),
    pushedSha: CommitShaSchema,
    baseStatus: BaseStatusSchema.optional(),
    // Từ đây là khoá thêm ở Phase 3 (T-10-23); dữ liệu cũ không có vẫn đọc được.
    via: prVia.optional(),
    /** `title`, `body`, `fallbackReason`, `commandStderrTail`, `missingEnv` chỉ có khi `compare`. */
    ...PrContentSchema.partial().shape,
    fallbackReason: prFallbackReason.optional(),
    commandStderrTail,
    missingEnv,
    /** SHA-256 của khối app vừa viết trong mô tả PR, để lần sau biết khối còn nguyên (R8b). */
    bodyBlockHash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
    /** Đã đẩy tiếp vào PR cũ; `url` là link PR đó. */
    continued: z.literal(true).optional(),
    /** Chỉ khi `continued`: đã cập nhật khối trong mô tả PR chưa. */
    bodyUpdated: z.boolean().optional(),
  })
  // `compare` được vắng `url`: đã push mà không suy được trang web của host (R6c).
  .refine((o) => (o.kind === 'pr' ? o.url !== undefined : o.kind === 'compare' || o.url === undefined), { message: 'url_for_kind', path: ['url'] })
  .refine((o) => o.via === undefined || (o.kind !== 'local' && (o.kind === 'compare') === (o.via === 'link')), { message: 'via_for_kind', path: ['via'] })
  .refine((o) => o.kind === 'compare' || (o.title ?? o.body ?? o.fallbackReason ?? o.commandStderrTail ?? o.missingEnv) === undefined, { message: 'compare_only', path: ['kind'] })
  .refine((o) => o.commandStderrTail === undefined || ['command_failed', 'command_no_url', 'command_timeout'].includes(o.fallbackReason ?? ''), {
    message: 'stderr_without_command', path: ['commandStderrTail'],
  })
  .refine((o) => (o.continued ? o.kind === 'pr' && o.via === undefined : o.bodyUpdated === undefined), { message: 'continued_only', path: ['continued'] });
export type GitPrOutput = z.infer<typeof GitPrOutputSchema>;

/** Vì sao không đẩy tiếp được vào PR cũ, khi người dùng có thể chọn "Mở PR mới" (F10 R8b, AC-10-30). Chưa đọc được PR thì không thuộc loại này. */
export const PR_PUSH_BLOCKS = ['pr_not_open', 'pr_head_moved', 'pr_branch_mismatch'] as const;
export type PrPushBlock = (typeof PR_PUSH_BLOCKS)[number];
/** Output của lần chạy `git.pr` bị `failed` vì một trong các lý do trên; lần chạy lỗi vì lý do khác không có output này. */
export const GitPrBlockedOutputSchema = z.strictObject({ pushBlocked: z.enum(PR_PUSH_BLOCKS) });
export type GitPrBlockedOutput = z.infer<typeof GitPrBlockedOutputSchema>;

// ───────────────────────── Payload event (F13 R1) ─────────────────────────

export const WorkspaceCreatedPayloadSchema = WorkspaceInfoSchema.pick({
  path: true,
  branch: true,
  baseSha: true,
  baseBranch: true,
  baseRef: true,
  fetchStale: true,
}).extend({ durationMs: z.number().int().nonnegative() });
export type WorkspaceCreatedPayload = z.infer<typeof WorkspaceCreatedPayloadSchema>;
/** Push đúng `checkedSha` lên branch của dev (R5). */
export const PushedPayloadSchema = z.strictObject({ branch: AidevBranchSchema, sha: CommitShaSchema, lfs: z.boolean() });
export type PushedPayload = z.infer<typeof PushedPayloadSchema>;
export const PrCreatedPayloadSchema = z.strictObject({
  kind: PrKindSchema,
  url: z.string().url().max(2000).optional(),
  branch: AidevBranchSchema,
  baseBranch: BaseBranchSchema,
  via: prVia.optional(),
  fallbackReason: prFallbackReason.optional(),
  missingEnv,
});
export type PrCreatedPayload = z.infer<typeof PrCreatedPayloadSchema>;
/** Đẩy tiếp vào PR cũ, thay cho `pr_created` (R8b). */
export const PrUpdatedPayloadSchema = z.strictObject({ url: PrUrlInputSchema, branch: AidevBranchSchema, sha: CommitShaSchema, bodyUpdated: z.boolean() });
/** Người dùng giao góp ý (R14): không có chữ của góp ý hay tên người viết. */
export const PrFeedbackGivenPayloadSchema = z.strictObject({ prUrl: PrUrlInputSchema, sessionId: IdSchema, count: z.number().int().nonnegative(), newPr: z.boolean() });
/**
 * `base_conflict {aheadBy, files, omitted?}` (R5b, F13 R1): `files` là các file đầu còn vừa event, `omitted` là số file xung đột không ghi,
 * gồm cả phần adapter đã bỏ ngoài {@link BASE_CONFLICT_FILES_MAX} file đầu (T-12-77). Event ghi trước T-12-77 có thể đã bị cắt mà
 * không có `omitted`. Danh sách adapter đưa nằm ở output của bước (`baseStatus`).
 */
export const BaseConflictPayloadSchema = z.strictObject({
  aheadBy: z.number().int().positive(),
  files: z.array(z.string().min(1)).min(1).max(BASE_CONFLICT_FILES_MAX),
  omitted: EventOmittedSchema.optional(),
});
export type BaseConflictPayload = z.infer<typeof BaseConflictPayloadSchema>;

// ───────────────────────── Port `Workspace` mở rộng (plan F10 §2) ─────────────────────────

/** Danh tính commit: luôn `user.name` / `user.email` của dev, không có dự phòng (R4). */
export interface GitIdentity {
  name: string;
  email: string;
}
/** Trailer commit (R4): `Aidev-Session`, `Aidev-Workflow`, `AI-Agent` (mỗi agent một dòng), `Aidev-Memory-Approval`. */
export const GIT_TRAILER_KEYS = ['Aidev-Session', 'Aidev-Workflow', 'AI-Agent', 'Aidev-Memory-Approval'] as const;
export type GitTrailerKey = (typeof GIT_TRAILER_KEYS)[number];
export interface GitTrailer {
  key: GitTrailerKey;
  value: string;
}

/** Cách chốt base (R1, R8): `remote` = `origin/<b>` sau fetch (gộp 60 s, R1c), `local` = HEAD branch local, fork = sha nguồn. */
export type BaseMode = 'remote' | 'local' | { forkSha: string };
export interface ResolvedBase {
  baseSha: string;
  baseRef: string;
  fetchedAt?: number;
  /** Fetch lỗi, dùng `origin/<b>` đã có (R1c). Chưa từng fetch → lỗi `fetch_failed`. */
  stale: boolean;
}

/** Trạng thái PR của một branch trên remote (R9): `unknown` khi không đọc được qua `gh`. */
export const REMOTE_BRANCH_PR_STATES = ['open', 'merged', 'closed', 'none', 'unknown'] as const;
export type RemoteBranchPrState = (typeof REMOTE_BRANCH_PR_STATES)[number];
/** Branch `aidev/<user>/*` của dev trên remote (R9) kèm trạng thái PR đọc qua `gh` khi có. */
export interface RemoteBranch {
  branch: string;
  sha: string;
  pr: RemoteBranchPrState;
}

/**
 * Mã lỗi `failed[].error` khi xoá branch trên remote (R9) do engine / adapter tự đặt; ngoài các mã này `error` có thể
 * là lý do git trả về (vd `push_rejected`). `branch_moved`: branch trên remote không còn ở sha mong đợi (đã tiến sau
 * khi liệt kê) → không xoá. `pr_open` / `pr_unknown`: PR đang mở / không đọc được trạng thái PR. `session_active`: branch
 * của session chưa kết thúc. `too_recent`: không có PR mà session kết thúc chưa đủ N ngày (hoặc không biết session).
 */
export const REMOTE_BRANCH_DELETE_ERRORS = ['branch_moved', 'pr_open', 'pr_unknown', 'session_active', 'too_recent'] as const;
export type RemoteBranchDeleteError = (typeof REMOTE_BRANCH_DELETE_ERRORS)[number];

/** Kết quả xoá branch trên remote theo từng branch (R9); branch đã không còn trên remote tính là đã xoá. */
export interface RemoteBranchDeleteResult {
  deleted: string[];
  failed: { branch: string; error: string }[];
}

/**
 * Phần F10 thêm vào port `Workspace` của S6 (plan F10 §2). Tách interface riêng để `adapters/git` cài dần theo
 * T-10-02 … T-10-06 và T-10-13; lõi nhận `GitWorkspacePort` khi T-10-08 nối vòng đời workspace.
 * Mọi lệnh ghi vào phần dùng chung của repo đi qua khoá repo (INV-19); push chỉ trong namespace của dev (R7).
 */
export interface GitWorkspacePort extends Workspace {
  resolveBase(req: { repo: string; baseBranch: string; mode: BaseMode; signal?: AbortSignalLike }): Promise<ResolvedBase>;
  /** `aidev/<user>/<seq>-<slug>`, kiểm trùng local + `ls-remote`, hậu tố `-2`, `-3`… (R1). */
  branchName(req: { repo: string; user: string; seq: number; title: string; workflowId: string }): Promise<string>;
  /** `add -A` + commit có danh tính + trailer, `--no-verify`; `baseSha` không còn là tổ tiên HEAD → `base_not_ancestor` (R4). */
  commit(req: {
    worktree: string;
    message: string;
    identity: GitIdentity;
    trailers: readonly GitTrailer[];
    baseSha: string;
    signal?: AbortSignalLike;
  }): Promise<{ sha: string | null }>;
  /** Base chưa tiến → `null`; đã tiến → `merge-tree` không đụng worktree (R5b). */
  baseStatus(req: { worktree: string; baseRef: string; baseSha: string; sha: string; signal?: AbortSignalLike }): Promise<BaseStatus | null>;
  /**
   * `gh pr create` (body qua stdin, label `aidev` nếu repo đã có) → `compare` → `local` (R6). `user` là namespace
   * của dev (plan F10 §2): `branch` ngoài `aidev/<user>/` → `namespace_violation`, không tạo gì (R7).
   */
  createPr(req: {
    worktree: string;
    branch: string;
    user: string;
    baseBranch: string;
    title: string;
    body: string;
    signal?: AbortSignalLike;
  }): Promise<{ kind: PrKind; url?: string }>;
  /**
   * Dọn một worktree (R9): `worktree remove` trong khoá repo, không xoá branch đã push. Việc cục bộ, mỗi lần một
   * worktree: handler gọi từng mục và ghi `error` của mục khi lời gọi ném lỗi (còn thay đổi chưa commit → `dirty_tree`).
   */
  removeWorktree(req: { repo: string; path: string; signal?: AbortSignalLike }): Promise<void>;
  /**
   * Chỉ liệt kê `aidev/<user>/*` của chính dev (R9), và chỉ branch đúng dạng R1 (`AIDEV_BRANCH_RE`): branch lạ trong
   * namespace (vd `aidev/<user>/wip`) không hiện và không xoá được qua app.
   */
  listRemoteBranches(req: { repo: string; user: string; signal?: AbortSignalLike }): Promise<RemoteBranch[]>;
  /**
   * Xoá các branch đã chọn bằng một lần push (R9), trả kết quả từng branch. Một branch ngoài namespace của `user` hoặc
   * sai dạng R1 → lỗi `namespace_violation`, không xoá gì. Branch có trong `expectedShas` chỉ bị xoá khi trên remote
   * vẫn ở đúng sha đó (`--force-with-lease=refs/heads/<b>:<sha>`); đã tiến → `failed` với `branch_moved`. Branch không
   * có trong `expectedShas` xoá không điều kiện như trước (tương thích ngược).
   */
  deleteRemoteBranches(req: {
    repo: string;
    user: string;
    branches: readonly string[];
    /** Branch → sha lúc liệt kê (`RemoteBranch.sha`); khoá phải thuộc `branches`. */
    expectedShas?: Readonly<Record<string, string>>;
    signal?: AbortSignalLike;
  }): Promise<RemoteBranchDeleteResult>;
}
