// Base của session chốt lúc tạo (F10 R1, R6e, R8b, R17, R18; §6): `sessions.workspace_pin_json`. Worktree đã tạo thì ở `workspace.ts`.
import { z } from 'zod';
import { CommitShaSchema } from './api/trust.ts';
import { PrUrlInputSchema } from './board/card.ts';
import { IdSchema } from './common.ts';
import { AidevBranchSchema, BaseBranchSchema, BaseRefSchema, BranchUserSchema, SparseSchema } from './workspace.ts';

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
  /**
   * Băm địa chỉ `origin` lúc tạo session (R6e): lệnh tạo PR có nhận biến môi trường chỉ chạy khi địa chỉ còn đúng như vậy. Không lưu địa chỉ
   * vì có thể kèm thông tin đăng nhập. Vắng = repo không có `origin`, hoặc session tạo trước khi có trường này.
   */
  originHash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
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
