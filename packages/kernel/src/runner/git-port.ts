// Port git của `ctx.git` (T-10-09): lõi khai, engine-host cài bằng `adapters/git`. File lá (chỉ type contracts) để
// `session/runtime.ts` import không tạo vòng phụ thuộc.
import type { BaseStatus, GitIdentity, GitPrOutput, GitTrailer, PrConfig, PrContinues } from '@aidev/contracts';

/** Worktree đã ghim (`workspace_json.path` + `gitDir`). */
export interface PinnedWorktree {
  path: string;
  gitDir: string;
}

/** Kết quả tạo PR (R6): phần output `git.pr` do cách tạo PR quyết định. */
export type PrMade = Pick<GitPrOutput, 'kind' | 'url' | 'via' | 'fallbackReason' | 'commandStderrTail' | 'missingEnv'>;

export interface CreatePrPortRequest {
  /** Để so `pr.create` với tập đã tin cậy của snapshot (INV-21) và làm sạch cây trước khi chạy (R6e). */
  session: { id: string; snapshotHash: string };
  branch: string;
  user: string;
  baseBranch: string;
  title: string;
  body: string;
  pr?: PrConfig | undefined;
  /** File khai khối `pr`, để so với tập đã tin cậy; vắng = `project.yaml`. */
  prFile?: string | undefined;
  /** Lệnh của project đã thử mà không ra PR: chỉ lấy link, không thử `gh` (R6). */
  linkOnly?: boolean;
  signal: AbortSignal;
}

/** Port git của `ctx.git` (engine-host nối `adapters/git`); lỗi của adapter (`WorkspaceError`…) ném nguyên. */
export interface SessionGitPort {
  /** Phiên bản aidev ghi vào mục nguồn gốc PR (R6); vắng = không rõ. */
  readonly appVersion?: string | undefined;
  /** `user.name` / `user.email` hiệu lực ở worktree (repo rồi global); thiếu một trong hai → null (R4). */
  identity(r: PinnedWorktree): Promise<GitIdentity | null>;
  commit(r: PinnedWorktree & { message: string; identity: GitIdentity; trailers: readonly GitTrailer[]; baseSha: string; signal: AbortSignal }): Promise<{ sha: string | null }>;
  baseStatus(r: PinnedWorktree & { baseRef: string; baseSha: string; sha: string; signal: AbortSignal }): Promise<BaseStatus | null>;
  /** Có remote → push đúng `checkedSha` lên branch của dev (R5, R7), trả `true`; không có remote → `false`, không push. */
  push(r: PinnedWorktree & { sessionId: string; branch: string; user: string; checkedSha: string; lfs: boolean; signal: AbortSignal }): Promise<boolean>;
  /** Đẩy `checkedSha` vào branch của PR đang review (R8b), sau khi kiểm lại PR còn mở và branch chưa đổi; không đẩy được → ném lỗi. */
  pushContinued(r: PinnedWorktree & { sessionId: string; continues: PrContinues; user: string; checkedSha: string; lfs: boolean; signal: AbortSignal }): Promise<void>;
  /** Mô tả của PR (R8b); không đọc / ghi được → ném lỗi, bên gọi coi là chưa cập nhật. */
  readPrBody(r: PinnedWorktree & { prUrl: string }): Promise<string>;
  writePrBody(r: PinnedWorktree & { prUrl: string; body: string }): Promise<void>;
  /** `pr` = khối của project trong snapshot (R6b); vắng = đoán loại host theo remote. */
  createPr(r: PinnedWorktree & CreatePrPortRequest): Promise<PrMade>;
}
