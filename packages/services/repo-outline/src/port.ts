// Cổng đọc git của gói, do engine-host nối (ADR-040).
/** `oid`: mã băm nội dung trong git. */
export interface RepoFile { path: string; bytes: number; oid: string }

/** Repo ở đúng một commit. */
export interface RepoAtCommit {
  sha: string;
  /** Mọi đường dẫn trong commit. */
  paths(): Promise<readonly string[]>;
  /** File thường mà `want` nhận, kèm cỡ. */
  files(want: (path: string) => boolean): Promise<readonly RepoFile[]>;
  /** Nội dung file lấy từ `files`, cùng thứ tự; không phải UTF-8 → null. */
  read(files: readonly RepoFile[]): Promise<readonly (string | null)[]>;
}

export interface RepoPort {
  /** Commit cấu hình lúc gọi; chưa có commit → null. Không có project → ném `not_found`. */
  open(projectId: string): Promise<RepoAtCommit | null>;
  /** Tên gọi của các file lệnh; đường dẫn tính từ `.claude/`, luật đặt tên như lúc chạy lệnh. */
  commands(files: readonly string[]): readonly [name: string, file: string][];
}
