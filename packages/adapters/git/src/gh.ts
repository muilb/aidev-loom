// Gọi `gh` (GitHub CLI): execFile qua ProcessRunner, đường dẫn tuyệt đối đã resolve, env allowlist (F10 R3, R6).
// Chỉ dùng `gh api user`, `gh label list`, `gh pr create` (plan F10 §6); lỗi → caller dùng phương án dự phòng.
import type { ProcessResult, ProcessRunner } from '@aidev/contracts';
import { appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LOCAL_TIMEOUT_MS } from './git.ts';
const logTiming = (o: Record<string, unknown>): void => appendFileSync(join(tmpdir(), 'aidev-timing.jsonl'), `${JSON.stringify({ at: Date.now(), ...o })}\n`);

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
  run(cwd: string, args: readonly string[], opts?: { stdin?: string; timeoutMs?: number }): Promise<ProcessResult>;
}

export function createGhClient(o: GhClientOptions): GhClient {
  return {
    run: async (cwd, args, opts = {}) => {
      const t0 = performance.now();
      const res = await o.runner.run({
        command: o.ghPath,
        args: [...args],
        cwd,
        timeoutMs: opts.timeoutMs ?? LOCAL_TIMEOUT_MS,
        ...(opts.stdin !== undefined ? { stdin: opts.stdin } : {}),
        passEnv: o.passEnv ?? GH_AUTH_ENV,
      });
      logTiming({ k: 'gh', cmd: args.slice(0, 2).join(' '), ms: performance.now() - t0, code: res.exitCode });
      return res;
    },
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
