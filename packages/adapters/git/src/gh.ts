// Gọi `gh` (GitHub CLI): execFile qua ProcessRunner, đường dẫn tuyệt đối đã resolve, env allowlist (F10 R3, R6).
// Chỉ dùng `gh api user`, `gh label list`, `gh pr create` (plan F10 §6), và truy vấn đọc PR của `pr-read.ts`; lỗi → caller dùng phương án dự phòng.
import type { AbortSignalLike, ProcessResult, ProcessRunner } from '@aidev/contracts';
import { LOCAL_TIMEOUT_MS } from './git.ts';

/** Biến xác thực của `gh` (mặc định của `passEnv`). */
export const GH_AUTH_ENV: readonly string[] = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GH_HOST', 'GH_CONFIG_DIR'];

export interface GhClientOptions {
  runner: ProcessRunner;
  /** Đường dẫn tuyệt đối của `gh` (resolve một lần, không lấy từ cwd). */
  ghPath: string;
  /** Biến env thêm ngoài allowlist; mặc định {@link GH_AUTH_ENV}. */
  passEnv?: readonly string[];
}

export interface GhClient {
  /** Chạy `gh <args>` trong `cwd`; không ném lỗi theo exit code — caller tự xem `exitCode`. */
  run(cwd: string, args: readonly string[], opts?: { stdin?: string; timeoutMs?: number; signal?: AbortSignalLike }): Promise<ProcessResult>;
}

export function createGhClient(o: GhClientOptions): GhClient {
  return {
    run: (cwd, args, opts = {}) =>
      o.runner.run({
        command: o.ghPath,
        args: [...args],
        cwd,
        timeoutMs: opts.timeoutMs ?? LOCAL_TIMEOUT_MS,
        ...(opts.stdin !== undefined ? { stdin: opts.stdin } : {}),
        ...(opts.signal ? { signal: opts.signal } : {}),
        passEnv: o.passEnv ?? GH_AUTH_ENV,
      }),
  };
}

export function ghOk(r: ProcessResult): boolean {
  return r.outcome === 'exited' && r.exitCode === 0;
}

/** Login `gh` đang đăng nhập (namespace F10 R1); chưa đăng nhập / lỗi → null. */
export async function ghLogin(gh: GhClient, cwd: string): Promise<string | null> {
  const r = await gh.run(cwd, ['api', 'user', '--jq', '.login'], { timeoutMs: 30_000 });
  const login = r.stdout.trim();
  return ghOk(r) && login !== '' ? login : null;
}
