// Lệnh tạo PR của project (`pr.create`, F10 R6e; T-10-27): thế giá trị vào từng đối số, ghi body ra file tạm, chạy không qua
// shell, đọc URL ở dòng cuối stdout. Bên gọi (T-10-28) đã so tin cậy (INV-21) và làm sạch cây trước khi tới đây.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  type AbortSignalLike, PR_CONTENT_LIMITS, PR_CREATE_PLACEHOLDERS, type PR_FALLBACK_REASONS, PrConfigSchema, type ProcessResult, type ProcessRunner,
  PrUrlInputSchema, redactSecrets,
} from '@aidev/contracts';
import { tailUtf8 } from './check-output.ts';
import { getEnvCI } from './env.ts';
import { canonicalPath } from './platform.ts';
import { SECRET_MIN, hideValues, linkHasValue } from './pr-env-mask.ts';

/** Hạn của lệnh tạo PR (R6e). */
export const PR_COMMAND_TIMEOUT_MS = 120_000;

export interface PrCommandRequest {
  /** `pr.create` đúng như khai báo, chưa thế giá trị. */
  create: readonly string[];
  /** Thư mục làm việc của lệnh: worktree của session, hoặc bản sạch khi project khai `pr.env` (R6e). */
  worktree: string;
  branch: string;
  baseBranch: string;
  /** Đã che secret (R6). */
  title: string;
  body: string;
  /** Tên biến project khai ở `pr.env`. */
  passEnv?: readonly string[];
  neverPassEnv?: readonly string[];
  /** Trang web của `origin`, đã bỏ phần đăng nhập: giá trị vốn nằm trong đó không làm link bị bỏ. */
  origin?: string;
  signal?: AbortSignalLike;
  /** Mặc định `PR_COMMAND_TIMEOUT_MS`. */
  timeoutMs?: number;
  /** Nơi đặt file body, ngoài worktree. Mặc định `os.tmpdir()`. */
  tempDir?: string;
}

export type PrCommandFailure = Extract<(typeof PR_FALLBACK_REASONS)[number], 'command_failed' | 'command_no_url' | 'command_timeout'>;

export type PrCommandResult =
  | { status: 'created'; url: string }
  /** `stderrTail`: 2 KB cuối của stderr, đã che secret; vắng khi lệnh không chạy được hoặc không in gì ra stderr. `missingEnv`: biến đã khai mà máy chưa có. */
  | { status: 'failed'; reason: PrCommandFailure; stderrTail?: string; missingEnv?: string[] }
  /** Session bị dừng: không phải lỗi của lệnh, bên gọi không rơi về link. */
  | { status: 'aborted' };

const PLACEHOLDER = new RegExp(`\\{(${PR_CREATE_PLACEHOLDERS.join('|')})\\}`, 'g');
type Values = Record<(typeof PR_CREATE_PLACEHOLDERS)[number], string>;

/**
 * Thế giá trị trong từng đối số, một lượt trên mẫu gốc: chữ giống chỗ thế nằm trong giá trị vừa thế giữ nguyên, `$&` trong
 * giá trị không có nghĩa đặc biệt. Số đối số không bao giờ đổi.
 */
const fillArgs = (args: readonly string[], values: Values): string[] =>
  args.map((arg) => arg.replace(PLACEHOLDER, (_m, name: keyof Values) => values[name]));

/** URL `https://` ở dòng cuối khác rỗng của stdout; không phải → null. Địa chỉ kèm tên hay mật khẩu bị từ chối. */
function urlOf(stdout: string): string | null {
  const line = stdout.trimEnd().split(/\r?\n/).pop()?.trim() ?? '';
  // Bộ đọc URL tự mã hoá khoảng trắng và ký tự điều khiển, nên phải chặn trước.
  return !/[\s\p{C}]/u.test(line) && PrUrlInputSchema.safeParse(line).success ? line : null;
}

const envValue = (name: string): string => getEnvCI(process.env, name)?.trim() ?? '';
/** Máy này có biến đủ để truyền cho lệnh tạo PR không; không trả giá trị. */
export const prEnvPresent = (name: string): boolean => envValue(name).length >= SECRET_MIN;

function resultOf(r: ProcessResult, secrets: readonly string[], origin: string | undefined): PrCommandResult {
  if (r.outcome === 'aborted') return { status: 'aborted' };
  // Không chạy được: không có stderr của lệnh. `r.error` có thể mang nguyên đối số nên không đưa ra ngoài.
  if (r.outcome === 'spawn_error') return { status: 'failed', reason: 'command_failed' };
  const ok = r.outcome === 'exited' && r.exitCode === 0;
  const url = ok ? urlOf(r.stdout) : null;
  if (url !== null && !linkHasValue(url, secrets, origin)) return { status: 'created', url };
  // Che trước rồi mới cắt: cắt trước thì khoá bị xẻ đôi, bộ che không nhận ra.
  const stderrTail = tailUtf8(redactSecrets(hideValues(r.stderr, secrets)).trim(), PR_CONTENT_LIMITS.stderrTail);
  const reason = r.outcome === 'timeout' ? 'command_timeout' : ok ? 'command_no_url' : 'command_failed';
  return { status: 'failed', reason, ...(stderrTail === '' ? {} : { stderrTail }) };
}

/** Xoá thư mục chứa file body. Tiến trình vừa bị kill có thể còn giữ file một lúc nên thử lại; vẫn không được thì để lại trong TEMP. */
const removeDir = (dir: string): Promise<void> => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined);

/** Chạy lệnh tạo PR của project. Không bao giờ reject: branch đã ở trên remote nên lệnh hỏng không làm fail bước. */
export async function runPrCommand(runner: ProcessRunner, req: PrCommandRequest): Promise<PrCommandResult> {
  const never = new Set((req.neverPassEnv ?? []).map((n) => n.toLowerCase()));
  const passEnv = (req.passEnv ?? []).filter((n) => !never.has(n.toLowerCase()) && prEnvPresent(n));
  const missingEnv = (req.passEnv ?? []).filter((n) => !passEnv.includes(n));
  const result = await run(runner, req, passEnv);
  return result.status === 'failed' && missingEnv.length > 0 ? { ...result, missingEnv } : result;
}

async function run(runner: ProcessRunner, req: PrCommandRequest, passEnv: readonly string[]): Promise<PrCommandResult> {
  if (req.signal?.aborted) return { status: 'aborted' };
  const [command, ...args] = req.create;
  // Kiểm lại quy tắc chỗ thế ngay tại nơi thế: giá trị không bao giờ đứng đầu đối số thành cờ, hay thành tên chương trình.
  if (command === undefined || !PrConfigSchema.safeParse({ create: req.create }).success) return { status: 'failed', reason: 'command_failed' };
  let dir: string | undefined;
  try {
    dir = canonicalPath(fs.mkdtempSync(path.join(req.tempDir ?? os.tmpdir(), 'aidev-pr-')));
    const bodyFile = path.join(dir, 'body.md');
    fs.writeFileSync(bodyFile, req.body, { encoding: 'utf8', flag: 'wx' });
    const result = await runner.run({
      command,
      args: fillArgs(args, { branch: req.branch, base: req.baseBranch, title: req.title, body_file: bodyFile }),
      cwd: req.worktree,
      timeoutMs: req.timeoutMs ?? PR_COMMAND_TIMEOUT_MS,
      ...(passEnv.length > 0 ? { passEnv } : {}),
      ...(req.neverPassEnv ? { neverPassEnv: req.neverPassEnv } : {}),
      ...(req.signal ? { signal: req.signal } : {}),
    });
    return resultOf(result, passEnv.map(envValue), req.origin);
  } catch {
    // Không ghi được file tạm (đĩa đầy, TEMP không ghi được): lệnh chưa chạy.
    return { status: 'failed', reason: 'command_failed' };
  } finally {
    if (dir !== undefined) await removeDir(dir);
  }
}
