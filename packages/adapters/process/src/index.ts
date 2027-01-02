/** @aidev/adapter-process — Spawn có timeout, kill cây tiến trình (Job Object), env sạch. Spike S6 — ADR-006. */
import type { ProcessResult, ProcessRunner, ProcessRunRequest, ShellRunRequest, TreeKillMethod } from '@aidev/contracts';
import { buildChildEnv } from './env.ts';
import type { ProcessPlatform, SpawnSpec } from './platform-api.ts';
import { currentPlatform } from './platform.ts';
import { runSpawn } from './run.ts';

export const PACKAGE_NAME = '@aidev/adapter-process';

export { BASE_ENV_ALLOWLIST, FORCED_ENV, buildChildEnv, getEnvCI } from './env.ts';
export { ExecutableNotFoundError, type ProcessPlatform, type ProcessTree, type TreeKiller, type TreeKillFallback } from './platform-api.ts';
export {
  canonicalPath, createTreeKiller, currentPlatform, finishTreeKills, isInside, onTreeKillFallback, pathKey, resolveExecutable, searchDirs, treeKillFallback,
} from './platform.ts';
export { UnsafeArgumentError, cmdExePath, quoteCmdArg } from './windows/cmd.ts';
export { isBatchFile } from './windows/resolve.ts';
export { stripLongPrefix } from './windows/paths.ts';
export { FINISH_KILLS_MAX_MS } from './windows/taskkill.ts';
export { DEFAULT_MAX_OUTPUT_BYTES, KILL_GRACE_MS } from './run.ts';
export {
  ENV_ERROR_EXIT, ENV_ERROR_RETRIES, SETUP_NO_CACHE_DIRS_WARNING, type CheckRunners, type CheckRunnersOptions, createCheckRunners, lockfileHash, sharedCacheDir, writeCheckOutput,
} from './check-runner.ts';
export { type AcquireOptions, type ExclusiveHolder, type ExclusiveLocks, type Release, createExclusiveLocks } from './check-lock.ts';
export {
  GUARD_DENY_EXIT, GUARD_LINE_MAX_BYTES, GUARD_REASON_MAX_CHARS, GUARD_START_MAX_MS, type GuardEnv, type GuardHostOptions, type GuardInput, type GuardScriptHost,
  type GuardSpec, type GuardVerdict, askSpawn, createGuardScriptHost,
} from './guard-host.ts';
export { SUMMARY_MAX_CHARS, TAIL_LINES, parseCheckOutput, tailFinding, tailUtf8, truncateUtf8 } from './check-output.ts';
export { PR_COMMAND_TIMEOUT_MS, type PrCommandFailure, type PrCommandRequest, type PrCommandResult, prEnvPresent, runPrCommand } from './pr-command.ts';

/** Thêm cho runner của package này: stdout nhị phân (vd `git cat-file --batch`), mỗi byte một ký tự latin1. */
export interface BinaryRunRequest extends ProcessRunRequest {
  stdoutEncoding?: 'latin1' | undefined;
}

export interface ProcessRunnerOptions {
  /** Env của engine (nguồn để lọc). Mặc định `process.env`. */
  parentEnv?: Readonly<Record<string, string | undefined>>;
  /** Ép cách kill cây (test so sánh). Mặc định Job Object, tự rơi về `taskkill` nếu không nạp được. */
  treeKill?: TreeKillMethod;
  /** Thư mục file output tạm. Mặc định `os.tmpdir()`. */
  tempDir?: string;
  /** Mặc định bản của hệ đang chạy. */
  platform?: ProcessPlatform;
}

function spawnErr(e: unknown, method: TreeKillMethod): ProcessResult {
  return {
    outcome: 'spawn_error',
    exitCode: null,
    stdout: '',
    stderr: '',
    truncated: false,
    durationMs: 0,
    treeKill: method,
    error: e instanceof Error ? e.message : String(e),
  };
}

/**
 * ProcessRunner của app. Cách tìm lệnh, shell và dừng cây lấy từ bản của hệ điều hành (`platform.ts`); trên Windows:
 * - executable resolve tuyệt đối qua PATH (không cwd); `.cmd/.bat` qua cmd.exe với đối số đã quote an toàn;
 * - env allowlist + `NoDefaultCurrentDirectoryInExePath=1`;
 * - Job Object (kill cả cây khi xong / timeout / abort / vượt output; engine crash cũng kill);
 * - stdout/stderr ra file tạm, giới hạn kích thước.
 */
export function createProcessRunner(opts: ProcessRunnerOptions = {}): ProcessRunner {
  const parentEnv = opts.parentEnv ?? process.env;
  const platform = opts.platform ?? currentPlatform;
  const killer = platform.createTreeKiller(opts.treeKill);
  const exec = (spec: SpawnSpec, req: ProcessRunRequest | ShellRunRequest, env: Record<string, string>): Promise<ProcessResult> =>
    runSpawn(
      spec,
      {
        cwd: req.cwd,
        env,
        timeoutMs: req.timeoutMs,
        signal: req.signal,
        maxOutputBytes: req.maxOutputBytes,
        stdin: req.stdin,
        stdoutEncoding: (req as BinaryRunRequest).stdoutEncoding,
        tempDir: opts.tempDir,
      },
      killer,
    );
  const childEnv = (req: ProcessRunRequest | ShellRunRequest): Record<string, string> =>
    buildChildEnv(parentEnv, { passEnv: req.passEnv, setEnv: req.setEnv, neverPassEnv: req.neverPassEnv });

  return {
    run(req) {
      const env = childEnv(req);
      let spec: SpawnSpec;
      try {
        // Tìm theo PATH của chính process con (đã lọc), không theo cwd.
        spec = platform.commandSpec(req.command, req.args, env, parentEnv);
      } catch (e) {
        return Promise.resolve(spawnErr(e, killer.method));
      }
      return exec(spec, req, env);
    },
    runShell(req) {
      return exec(platform.shellSpec(req.commandLine, parentEnv), req, childEnv(req));
    },
  };
}
