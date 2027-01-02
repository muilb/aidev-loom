// Cổng đọc git của `service-config` và gói này (ADR-014 §2: package dịch vụ không import `adapters`). `engine-host` nối bằng
// `adapters/git` (T-10-03: `readConfigTree`; `lastCommitOf`) + parse YAML. Chỉ đọc commit, không đọc working tree.
import type { ConfigFile, ConfigFileUse, TrustInfo } from '@aidev/contracts';

/** Commit gần nhất đổi file chứa lệnh (contract `TrustLastCommitSchema`). */
export type TrustLastCommit = NonNullable<TrustInfo['diff']>['added'][number]['lastCommit'];

/** `.aidev/` ở một commit: danh sách file + tài liệu YAML đã parse (engine-host parse; `data: undefined` = parse lỗi). */
export interface ConfigSnapshot {
  configSha: string;
  files: string[];
  /** File cấu hình có mặt, đuôi nào đang dùng (02 §3.9); vắng = bên đọc không cho biết. */
  configFiles?: ConfigFileUse[];
  documents: { path: string; data: unknown }[];
}

/** Đọc `.aidev/` ở một ref (Phase 1 có sẵn dạng này ở `service-project`). */
export interface ConfigReader {
  /** `ref` không có → null. */
  read(root: string, ref: string): Promise<ConfigSnapshot | null>;
}

/** Một file YAML ở một commit: `present: false` = commit có nhưng không có file; `data: undefined` = parse lỗi / quá lớn. */
export interface ConfigDoc {
  sha: string;
  present: boolean;
  /** File đã đọc (`.yaml` hay `.yml`, 02 §3.9); vắng = đúng tên đã hỏi. */
  path?: string;
  /** File `.yml` bị bỏ vì có `.yaml` cùng tên. */
  ignored?: string;
  data?: unknown;
}

/**
 * `ConfigGitPort` (F12 R2b, R2c; T-12-15, T-12-16): đọc `.aidev/`, một file YAML ở một ref, và commit gần nhất đổi một file
 * (`git log -1 <sha> -- <file>`).
 */
export interface ConfigGitPort extends ConfigReader {
  /** Commit gần nhất (tính từ `sha` trở về) đổi `file`, kể cả commit xoá file; không tìm được → null. */
  lastCommit(root: string, sha: string, file: string): Promise<TrustLastCommit | null>;
  /** File cấu hình `file` ở `ref`, đuôi nào đang dùng thì đọc file đó; `ref` không có → null. */
  readDoc(root: string, ref: string, file: ConfigFile): Promise<ConfigDoc | null>;
  /**
   * `.aidev/` của commit `configSha` khác của commit bản nhóm `teamSha` (so tree hash, 02 §3.9; adapters/git
   * `aidevDiffers`). Hai sha đầy đủ; `teamSha` là commit bản nhóm thật sự áp (cả bản dự phòng).
   */
  teamConfigDiffers(root: string, teamSha: string, configSha: string): Promise<boolean>;
  /** File trong `dir` mà working tree khác commit `sha` (sửa, xoá, mới chưa theo dõi; AC-12-13). Lỗi → null. */
  uncommitted(root: string, sha: string, dir: string): Promise<string[] | null>;
  /** Chạy `fn` sao cho mỗi ref chỉ đọc một lần trong đó (adapters/git `withRefView`); vắng → mỗi lần hỏi tự đọc. */
  refView?<T>(fn: () => Promise<T>): Promise<T>;
}
