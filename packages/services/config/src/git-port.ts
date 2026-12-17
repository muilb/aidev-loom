// Cổng đọc git của `service-config` (ADR-014 §2: package dịch vụ không import `adapters`). `engine-host` nối bằng
// `adapters/git` (T-10-03: `readConfigTree`; `lastCommitOf`) + parse YAML. Chỉ đọc commit, không đọc working tree.
import type { TrustInfo } from '@aidev/contracts';

/** Commit gần nhất đổi file chứa lệnh (contract `TrustLastCommitSchema`). */
export type TrustLastCommit = NonNullable<TrustInfo['diff']>['added'][number]['lastCommit'];

/** `.aidev/` ở một commit: danh sách file + tài liệu YAML đã parse (engine-host parse; `data: undefined` = parse lỗi). */
export interface ConfigSnapshot {
  configSha: string;
  files: string[];
  documents: { path: string; data: unknown }[];
}

/** Đọc `.aidev/` ở một ref (Phase 1 có sẵn dạng này ở `service-project`). */
export interface ConfigReader {
  /** `ref` không có → null. */
  read(root: string, ref: string): Promise<ConfigSnapshot | null>;
}

/** `ConfigGitPort` (F12 R2b, T-12-15): đọc `.aidev/` + commit gần nhất đổi một file (`git log -1 <sha> -- <file>`). */
export interface ConfigGitPort extends ConfigReader {
  /** Commit gần nhất (tính từ `sha` trở về) đổi `file`, kể cả commit xoá file; không tìm được → null. */
  lastCommit(root: string, sha: string, file: string): Promise<TrustLastCommit | null>;
}
