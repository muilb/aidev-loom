// `CheckRunner` của F08 (02 §6, F08 R1b, R4, Q-F08-1): `setup` theo hash lockfile, chạy `run` qua cmd.exe (ADR-006),
// exit 0 / 2 / khác, chạy lại exit 2 ≤ 2 lần rồi `env_error`, `retry_on_flaky`, timeout = fail, output 10 MB →
// `output_limit`, huỷ → kill cả cây. Output và finding qua bộ che secret (INV-12) trước khi ghi đĩa / trả về.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  type AbortSignalLike, type CheckRunRequest, type CheckRunResult, type ChecksRunner, KNOWN_LOCKFILES, type ProcessResult,
  type ProcessRunner, redactSecrets, type Workspace,
} from '@aidev/contracts';
import { type ExclusiveLocks, type Release, createExclusiveLocks } from './check-lock.ts';
import { parseCheckOutput } from './check-output.ts';

/** Exit code "lỗi môi trường" (02 §6.2): không tính lượt sửa, chạy lại. */
export const ENV_ERROR_EXIT = 2;
/** Số lần chạy lại tối đa khi exit 2 (F08 R4): tổng cộng 3 lần chạy. */
export const ENV_ERROR_RETRIES = 2;

export interface CheckRunnersOptions {
  /** `<AIDEV_HOME>`: cache dùng chung ở `<AIDEV_HOME>/cache/<projectId>/<tên>` (F08 R1b). */
  aidevHome: string;
  /** Chạy `cmd.exe /d /v:off /s /c` (ADR-006). Mặc định truyền từ `createProcessRunner()` ở engine-host. */
  processRunner: ProcessRunner;
  /** Làm sạch cây trước `setup` (02 §6.4; `adapters/git`, T-08-04). Vắng → không làm sạch (test). Lỗi ném ra nguyên. */
  cleanTree?: Workspace['cleanTree'];
  /** Biến env của engine được truyền thêm ngoài allowlist (02 §5). */
  passEnv?: readonly string[];
  /** Khoá `exclusive` (F08 R2b). Vắng → mỗi `createCheckRunners` một bộ khoá riêng (một engine = một bộ). */
  locks?: ExclusiveLocks;
  now?: () => number;
}

/** Bộ chạy check của engine: trạng thái chung (`setup` đã chạy theo hash lockfile); mỗi session một thư mục output. */
export interface CheckRunners {
  /** `CheckRunner` ghi output vào `outputDir` (thư mục artifacts của session, 01 §5.1). */
  at(outputDir: string): ChecksRunner;
}

/** `<AIDEV_HOME>/cache/<projectId>/<tên>` (F08 R1b). */
export function sharedCacheDir(aidevHome: string, projectId: string, name: string): string {
  return path.join(aidevHome, 'cache', projectId, name);
}

/**
 * SHA-256 các lockfile đã biết ở **gốc** worktree (Q-F08-1, 02 §6.1). Lockfile ở thư mục con không tính: đổi nó thì
 * `setup` không chạy lại — giới hạn đã biết của Q-F08-1.
 */
export function lockfileHash(worktree: string): string {
  const h = createHash('sha256');
  for (const name of KNOWN_LOCKFILES) {
    const file = path.join(worktree, name);
    if (!fs.existsSync(file)) continue;
    h.update(`${name}\0`);
    h.update(fs.readFileSync(file));
    h.update('\0');
  }
  return h.digest('hex');
}

/** Cảnh báo trong log khi check có `setup` mà `cache_dirs` rỗng: `setup` chạy lại mỗi lần (Owner chốt 2026-12-18, #285). */
export const SETUP_NO_CACHE_DIRS_WARNING =
  '# cảnh báo: check có setup nhưng cache_dirs rỗng → setup chạy lại mỗi lần (làm sạch cây có thể đã xoá thư mục setup tạo). Khai thư mục setup tạo (vd node_modules) trong cache_dirs để bỏ qua setup khi lockfile không đổi.\n';

/** Mọi `cache_dirs` còn là thư mục trong worktree (worktree xoá rồi tạo lại cùng đường dẫn → thiếu → chạy lại `setup`). */
function cacheDirsPresent(worktree: string, dirs: readonly string[]): boolean {
  return dirs.every((d) => fs.statSync(path.join(worktree, d), { throwIfNoEntry: false })?.isDirectory() === true);
}

type Phase = 'setup' | 'run';
type Verdict = Pick<CheckRunResult, 'status' | 'reason' | 'flaky'>;

interface Attempt {
  phase: Phase;
  verdict: Verdict;
  result: ProcessResult;
}

/** Phân loại một lần chạy; `retry_*` = chạy lại (exit 2 còn lượt, hoặc exit khác còn lượt `retry_on_flaky`). */
function classify(r: ProcessResult, envErrors: number, flakyLeft: number): Verdict | 'retry_env' | 'retry_flaky' {
  if (r.outcome === 'aborted') return { status: 'cancelled', flaky: false };
  if (r.outcome === 'spawn_error') return { status: 'env_error', flaky: false };
  if (r.outcome === 'timeout') return { status: 'failed', reason: 'timeout', flaky: false };
  // Process ghi quá giới hạn rồi tự thoát trước khi bị kill vẫn là `output_limit` (02 §6.2: output > 10 MB → fail).
  if (r.outcome === 'output_limit' || r.truncated) return { status: 'failed', reason: 'output_limit', flaky: false };
  if (r.exitCode === 0) return { status: 'passed', flaky: false };
  if (r.exitCode === ENV_ERROR_EXIT) return envErrors < ENV_ERROR_RETRIES ? 'retry_env' : { status: 'env_error', flaky: false };
  return flakyLeft > 0 ? 'retry_flaky' : { status: 'failed', flaky: false };
}

/** Một khối log của một lần chạy (đã che secret). */
function logBlock(phase: Phase, n: number, cmd: string, r: ProcessResult): string {
  const head = `# ${phase} #${n}: ${cmd}\n# outcome=${r.outcome} exit=${r.exitCode ?? '-'} ${r.durationMs}ms${r.truncated ? ' (truncated)' : ''}`;
  const err = r.error === undefined ? '' : `\n# error: ${r.error}`;
  return redactSecrets(`${head}${err}\n--- stdout ---\n${r.stdout}\n--- stderr ---\n${r.stderr}\n`);
}

/** Ghi file output mới `<tên>-<n>.log` trong `dir` (không ghi đè file của lần chạy trước). */
export function writeCheckOutput(dir: string, name: string, text: string): string {
  fs.mkdirSync(dir, { recursive: true });
  for (let n = 1; ; n++) {
    const file = path.join(dir, `${name}-${n}.log`);
    try {
      fs.writeFileSync(file, text, { flag: 'wx' });
      return file;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  }
}

interface RunCtx {
  req: CheckRunRequest;
  signal: AbortSignalLike | undefined;
  env: Record<string, string>;
  log: string[];
}

/** Biến env của `shared_cache` → thư mục cache dùng chung (tạo nếu chưa có). */
function cacheEnv(home: string, req: CheckRunRequest): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, dir] of Object.entries(req.sharedCache)) {
    const abs = sharedCacheDir(home, req.projectId, dir);
    fs.mkdirSync(abs, { recursive: true });
    env[name] = abs;
  }
  return env;
}

function result(c: RunCtx, dir: string, started: number, now: () => number, a: Attempt | null): CheckRunResult {
  const outputPath = writeCheckOutput(dir, c.req.def.name, c.log.join('\n'));
  const base = { name: c.req.def.name, durationMs: Math.max(0, now() - started), outputPath, cached: false };
  if (!a) return { ...base, status: 'cancelled', exitCode: null, summary: null, findings: [], flaky: false };
  const { status, reason, flaky } = a.verdict;
  const parsed = parseCheckOutput(a.result.stdout, a.result.stderr, status === 'passed');
  return {
    ...base,
    status,
    exitCode: a.result.exitCode,
    summary: parsed.summary,
    findings: status === 'cancelled' ? [] : parsed.findings,
    ...(reason ? { reason } : {}),
    flaky,
  };
}

/** Lấy khoá `exclusive` nếu check có khai (R2b); `undefined` = không cần khoá, `null` = huỷ trong lúc chờ. */
async function lockFor(locks: ExclusiveLocks, req: CheckRunRequest, signal: AbortSignalLike | undefined): Promise<Release | null | undefined> {
  const group = req.def.exclusive;
  if (group === undefined) return undefined;
  return locks.acquire(req.projectId, group, { sessionSeq: req.sessionSeq, check: req.def.name }, {
    ...(signal ? { signal } : {}),
    ...(req.onWait ? { onWait: (h) => req.onWait?.(h) } : {}),
  });
}

export function createCheckRunners(o: CheckRunnersOptions): CheckRunners {
  const now = o.now ?? Date.now;
  const locks = o.locks ?? createExclusiveLocks();
  /**
   * `worktree \0 setup` → hash lockfile của lần `setup` pass gần nhất. Bỏ qua `setup` chỉ khi có `cache_dirs`, hash không
   * đổi VÀ mọi `cache_dirs` còn trên đĩa (worktree xoá rồi tạo lại cùng đường dẫn → chạy lại). `cache_dirs` rỗng → làm sạch
   * cây xoá mọi thứ `setup` tạo nên luôn chạy lại `setup`, kèm cảnh báo trong log (review #184, Owner chốt 2026-12-18).
   */
  const setupDone = new Map<string, string>();

  /** Chạy một lệnh với chính sách chạy lại (exit 2 ≤ 2 lần; exit khác ≤ `retryOnFlaky` lần). */
  async function attempt(c: RunCtx, phase: Phase, cmd: string, retryOnFlaky: number): Promise<Attempt> {
    let envErrors = 0;
    let flakyUsed = 0;
    for (let n = 1; ; n++) {
      const result = await o.processRunner.runShell({
        commandLine: cmd,
        cwd: c.req.worktree,
        timeoutMs: c.req.def.timeoutSec * 1000,
        setEnv: c.env,
        ...(o.passEnv ? { passEnv: o.passEnv } : {}),
        ...(c.signal ? { signal: c.signal } : {}),
      });
      c.log.push(logBlock(phase, n, cmd, result));
      const v = classify(result, envErrors, retryOnFlaky - flakyUsed);
      if (v === 'retry_env') envErrors += 1;
      else if (v === 'retry_flaky') flakyUsed += 1;
      else return { phase, result, verdict: v.status === 'passed' && flakyUsed > 0 ? { ...v, flaky: true } : v };
    }
  }

  async function setupAndRun(c: RunCtx): Promise<Attempt> {
    const { def, worktree } = c.req;
    if (def.setup !== undefined) {
      const key = `${worktree}\0${def.setup}`;
      const hash = lockfileHash(worktree);
      const kept = c.req.cacheDirs.length > 0;
      if (!kept) c.log.push(SETUP_NO_CACHE_DIRS_WARNING);
      if (kept && setupDone.get(key) === hash && cacheDirsPresent(worktree, c.req.cacheDirs)) c.log.push(`# setup: bỏ qua (hash lockfile không đổi ${hash.slice(0, 12)})\n`);
      else {
        const s = await attempt(c, 'setup', def.setup, 0);
        if (s.verdict.status !== 'passed') return s;
        setupDone.set(key, hash);
      }
    }
    return attempt(c, 'run', def.run, def.retryOnFlaky);
  }

  return {
    at(outputDir) {
      return {
        async run(req, signal) {
          const c: RunCtx = { req, signal, env: {}, log: [] };
          if (signal?.aborted) return result(c, outputDir, now(), now, null);
          const release = await lockFor(locks, req, signal);
          if (release === null) {
            c.log.push(`# exclusive ${req.def.exclusive ?? ''}: huỷ trong lúc chờ khoá\n`);
            return result(c, outputDir, now(), now, null);
          }
          // Thời gian chờ khoá không tính vào thời lượng / timeout (R2b, AC-08-10).
          const started = now();
          try {
            await o.cleanTree?.({ worktree: req.worktree, keepDirs: req.cacheDirs, ...(signal ? { signal } : {}) });
            c.env = cacheEnv(o.aidevHome, req);
            return result(c, outputDir, started, now, await setupAndRun(c));
          } catch (e) {
            // Bị dừng lúc đang làm sạch cây: lệnh chưa chạy, kết quả là đã huỷ, không phải lỗi.
            if (!signal?.aborted) throw e;
            return result(c, outputDir, started, now, null);
          } finally {
            release?.();
          }
        },
      };
    },
  };
}
