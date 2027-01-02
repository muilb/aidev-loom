/**
 * Luật đường dẫn theo hệ điều hành (ADR-049 quyết định 2, T-06-71): một giao diện, mỗi hệ một bản cài (`paths.ts` cho Windows,
 * `paths-linux.ts` cho Linux). Chuỗi kiểm tra, danh sách nhạy cảm và rule deny chỉ dùng giao diện này, không biết đang ở hệ nào.
 */
export interface PathEnv {
  /** Thư mục làm việc tuyệt đối; đường dẫn tương đối tính từ đây, không phải từ thư mục của engine. */
  cwd: string;
  /** Thư mục home tuyệt đối. */
  home: string;
  /** Tên máy (COMPUTERNAME) — để nhận UNC loopback. Chỉ Windows. */
  computerName?: string;
  /** `fs.realpathSync.native` hoặc giả lập; ném lỗi khi không tồn tại. */
  realpath: (p: string) => string;
  /** Đích của liên kết, `null` khi có mà không phải liên kết; ném lỗi khi không tồn tại. Chỉ Linux. */
  readLink?: (p: string) => string | null;
  /** Vắng = luật Windows. */
  rules?: PathRules;
}

export type CanonResult =
  | { ok: true; path: string; key: string; exists: boolean; stream?: string; notes: string[] }
  | { ok: false; reason: string };

/** Phần cố định của pattern Glob; `unsafe` = không xác định được gốc duyệt. */
export interface GlobBase {
  base: string;
  hasGlob: boolean;
  unsafe?: string;
}

export interface PathRules {
  /** Khoá so sánh: hai đường dẫn đã chuẩn hoá cùng khoá là cùng một file. */
  key(p: string): string;
  /** `child` nằm trong (hoặc bằng) `parent`. */
  isWithin(child: string, parent: string): boolean;
  basename(p: string): string;
  join(...parts: string[]): string;
  /** Các đoạn đi từ `from` tới `to`. */
  steps(from: string, to: string): string[];
  /** Đường dẫn thật mà hệ điều hành sẽ mở; không xác định được → lỗi, và nơi gọi chặn. */
  canonicalize(raw: string, env: PathEnv): CanonResult;
  globBase(pattern: string): GlobBase;
  /** Các đoạn của đường dẫn tuyệt đối cho rule của provider (ổ đĩa viết `c`); không viết được thành rule → null. */
  ruleSegments(p: string): string[] | null;
}
