// Giao diện chung của phần khác nhau theo hệ điều hành (ADR-049): mỗi hệ một bản cài, `platform.ts` chọn một lần.
import type { TreeKillMethod } from '@aidev/contracts';

type Env = Readonly<Record<string, string | undefined>>;

/** Đối số chuẩn bị cho `spawn`. `verbatim` = `windowsVerbatimArguments` (Node không tự quote lại; ngoài Windows không có tác dụng). */
export interface SpawnSpec {
  file: string;
  args: string[];
  verbatim: boolean;
}

export class ExecutableNotFoundError extends Error {
  readonly command: string;
  constructor(command: string, reason: string) {
    super(`Không tìm thấy lệnh '${command}': ${reason}`);
    this.name = 'ExecutableNotFoundError';
    this.command = command;
  }
}

/** Tìm lệnh và dựng lệnh spawn. */
export interface CommandRules {
  /** Thư mục tuyệt đối trong PATH của `env`; bỏ mục rỗng và mục tương đối (sẽ bị hiểu theo cwd). */
  searchDirs(env: Env): string[];
  /** Đường dẫn tuyệt đối của lệnh, không bao giờ lấy từ cwd. Không có → `ExecutableNotFoundError`. */
  resolveExecutable(command: string, env: Env): string;
  /** Tên lệnh + argv → lệnh spawn: tìm theo PATH của process con (`env`), không để shell hiểu lại đối số. `parentEnv` = env của engine. */
  commandSpec(command: string, args: readonly string[], env: Env, parentEnv: Env): SpawnSpec;
  /** Một dòng lệnh chạy qua shell cố định của hệ. */
  shellSpec(commandLine: string, parentEnv: Env): SpawnSpec;
}

/** Chuẩn hoá và so đường dẫn. */
export interface PathRules {
  /** Đường dẫn tuyệt đối đã theo link, đúng tên trên đĩa; phần đuôi chưa tồn tại được nối lại. */
  canonicalPath(input: string): string;
  /** Khoá để so hai đường dẫn. */
  pathKey(input: string): string;
  /** `child` nằm trong (hoặc bằng) `parent`. */
  isInside(parent: string, child: string): boolean;
}

/** Một cây tiến trình đang theo dõi. */
export interface ProcessTree {
  readonly method: TreeKillMethod;
  /** Kill mọi process trong cây (kể cả cháu đã mất cha, process `detached`). Gọi nhiều lần được. */
  kill(): void;
  /** Kill phần còn lại (nếu có) và giải phóng handle. */
  dispose(): void;
}

export interface TreeKiller {
  readonly method: TreeKillMethod;
  /** Gọi **ngay** sau `spawn` (cùng tick) để thu hẹp khoảng hở trước khi process gốc kịp sinh con. */
  attach(pid: number): ProcessTree;
}

/** Vì sao engine không dùng được Job Object (T-08-19). */
export interface TreeKillFallback {
  /** `koffi_unavailable`: không nạp được koffi (thiếu file, bị phần mềm diệt virus chặn…); `job_rejected`: Windows từ chối gán process vào job. */
  reason: 'koffi_unavailable' | 'job_rejected';
  message: string;
}

/** Dừng cả cây tiến trình. */
export interface TreeKillRules {
  /** `prefer` để test so sánh; vắng = cách tốt nhất của hệ. */
  createTreeKiller(prefer?: TreeKillMethod): TreeKiller;
  /** Đang phải dùng cách dự phòng? `null` = không. */
  treeKillFallback(): TreeKillFallback | null;
  /** Gọi `cb` một lần khi engine phải dùng cách dự phòng: ngay nếu đã biết, không thì lúc xảy ra. Trả hàm huỷ. */
  onTreeKillFallback(cb: (f: TreeKillFallback) => void): () => void;
  /** Dọn nốt (đồng bộ) trước khi engine thoát; `false` = quá hạn. */
  finishTreeKills(maxMs?: number): boolean;
}

export interface ProcessPlatform extends CommandRules, PathRules, TreeKillRules {}
