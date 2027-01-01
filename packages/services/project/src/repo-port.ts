// Cổng kiểm repo (F12 R1, plan F12 §1): kernel chỉ khai kiểu, `adapters/git` cài đặt (kernel không import adapter — 01 §3.1).
// Kiểu cấu trúc: adapter trả object cùng hình dạng, engine-host truyền vào `registerProjectHandlers(router, {repo})`.

import type { FetchFailure } from '@aidev/contracts';

/** Nơi lấy về và nơi đẩy lên của `origin` (F10 R5). */
export interface OriginRecord {
  fetch: readonly string[];
  push: readonly string[];
}

export interface GitIdentity {
  name: string;
  email: string;
}

/** Kết quả kiểm một thư mục người dùng chọn. */
export type RepoInspection =
  | { kind: 'not_repo' }
  /** Thư mục nằm trong repo nhưng không phải gốc (AC-12-01): `root` = gốc đúng. */
  | { kind: 'not_root'; root: string }
  | {
      kind: 'ok';
      /** Gốc repo, đường dẫn tuyệt đối dạng của hệ điều hành. */
      root: string;
      hasCommit: boolean;
      /** `user.name` + `user.email` hiệu lực ở repo; thiếu một trong hai → null (F12 R3c). */
      identity: GitIdentity | null;
      /** URL `origin` đã bỏ thông tin đăng nhập; null = không có `origin`. */
      remote: string | null;
      /** Nơi lấy về và nơi đẩy lên thật của `origin` (sau `insteadOf`, `pushurl`), đã bỏ thông tin đăng nhập; null = không có `origin`. Adapter cũ không gửi. */
      origin?: OriginRecord | null;
      /** Branch mặc định của `origin` (`origin/HEAD` hoặc `ls-remote --symref`); null = không xác định. */
      remoteDefaultBranch: string | null;
      /** `origin` có trả lời trong hạn chờ ngắn; false → không fetch lúc thêm project (T-12-64). */
      remoteReachable: boolean;
      /** Branch đang checkout; null = detached. */
      headBranch: string | null;
      /** Repo dùng LFS (`.gitattributes` có `filter=lfs`). */
      usesLfs: boolean;
      /** `git lfs` có trên máy. */
      lfsAvailable: boolean;
      hasSubmodules: boolean;
    };

export interface RepoInspector {
  inspect(dir: string): Promise<RepoInspection>;
  /** Fetch một branch của `origin` (qua khoá repo); lỗi mạng / xác thực → `{ok: false}` kèm lý do, không ném. */
  fetchBranch(root: string, branch: string): Promise<{ ok: true } | { ok: false; why: FetchFailure; text: string }>;
  /** URL `origin` hiện tại đã bỏ thông tin đăng nhập; null = không có `origin`. */
  remote(root: string): Promise<string | null>;
  /** Như `RepoInspection.origin`, đọc lại lúc này (ghi nhận cho project thêm trước khi app lưu trường này). */
  origin?(root: string): Promise<OriginRecord | null>;
  /** Hỏi `origin` branch mặc định ngay lúc này, không đọc dữ liệu cũ trên máy (T-12-69). `reachable: false` = không trả lời trong hạn chờ ngắn; hỏi ngầm (có `background`) thì chờ lâu hơn. */
  remoteDefault(root: string, background?: AbortSignal): Promise<{ reachable: boolean; branch: string | null }>;
  /** Danh tính git hiện tại (đọc lại khi kiểm sức khoẻ). */
  identity(root: string): Promise<GitIdentity | null>;
}
