// Dữ liệu bước `policy` cần (T-08-08): khai tạm ở đây, gắn vào `ctx.checks` (như `prepare` của #285) vì `StepContextPorts`
// của contracts chưa có cổng policy — cần PR contracts vào `main` (ghi ở mục "Cần Owner quyết" của PR). `engine-host` cài.
import type { AbortSignalLike, CheckRunner } from '@aidev/contracts';
import type { PolicyDiffEntry } from './rules.ts';

export interface PolicyPort {
  /** Khe `policy` của snapshot session (policy đã hợp lúc tạo, T-08-12; INV-04). `undefined` = snapshot không có khe. */
  snapshotPolicy(): unknown;
  /** `checkedSha` của step run `check` passed gần nhất của session; `null` = chưa có (workflow chỉ có `review`). */
  lastCheckedSha(): string | null;
  /** `memory_commits` của session: sha → `content_hash` đã duyệt (02 §8.2; Phase 2 rỗng, F15 là Phase 3). */
  approvedMemory(): ReadonlyMap<string, string>;
  /** Diff `from..to` (`diff --raw -z` + numstat, chưa có nội dung). */
  diff(from: string, to: string, signal?: AbortSignalLike): Promise<PolicyDiffEntry[]>;
  /** Nội dung `path` ở commit `sha`; `null` = không có / gitlink / quá lớn. */
  show(sha: string, path: string, signal?: AbortSignalLike): Promise<string | null>;
  /** Commit `ancestor` nằm trong lịch sử của `sha`, kể cả chính nó. */
  isAncestor(ancestor: string, sha: string, signal?: AbortSignalLike): Promise<boolean>;
  /** Commit trong `from..to` (cũ trước) kèm file mỗi commit chạm. */
  commits(from: string, to: string, signal?: AbortSignalLike): Promise<{ sha: string; files: string[] }[]>;
}

/** `ctx.checks` có thêm cổng policy (engine-host gắn ở lớp ngoài cùng). */
export type PolicyCapable = CheckRunner & { policy?: PolicyPort };
