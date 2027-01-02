// Cách tạo PR thứ nhất (F10 R6, R6e; T-10-28): project khai `pr.create` thì so lệnh với tập đã tin cậy của snapshot (INV-21), làm sạch
// cây như trước khi chạy check, rồi chạy lệnh. Lệnh lấy từ snapshot, không đọc lại file trong worktree. Không ra PR → link mở trang của host kèm lý do, không thử `gh`.
// Project khai `pr.env` (T-10-52) → lệnh nhận biến của máy nên chạy từ bản sạch ở commit cấu hình, không chạy trong worktree, và chỉ khi `origin`
// còn đúng địa chỉ lúc tạo session.
import { CleanCopyRemoteError, type OriginAddress, originHash } from '@aidev/adapter-git';
import { type PrCommandRequest, type PrCommandResult, createProcessRunner, runPrCommand } from '@aidev/adapter-process';
import { pinConfigSha, type ProcessRunner, webUrlOf, type WorkspacePin } from '@aidev/contracts';
import type { CreatePrPortRequest, PinnedWorktree, PrMade, SessionGitPort } from '@aidev/kernel';
import { type RuntimeTrust, prCommand } from '@aidev/service-config';
import type { ChecksWiring } from './checks.ts';
import type { PrCopyRequest } from './pr-clean-copy.ts';

export interface PrCommandDeps {
  trust: Pick<RuntimeTrust, 'isTrusted'>;
  cleanSession: ChecksWiring['cleanSession'];
  /** Địa chỉ `origin` lúc này; link PR chỉ nhận khi cùng máy chủ với nó. Null = không có. */
  origin(at: PinnedWorktree): Promise<OriginAddress | null>;
  /** Base đã chốt của session đầu chuỗi: lệnh có `pr.env` chạy ở commit cấu hình của nó; null = không biết, không chạy. */
  startPin(sessionId: string): WorkspacePin | null;
  cleanCopy<T>(r: PrCopyRequest, fn: (dir: string) => Promise<T>): Promise<T>;
  /** Khoá của các hãng AI và Jev: không bao giờ truyền, dù project khai ở `pr.env`. */
  neverPassEnv?: () => readonly string[];
  /** Mặc định `createProcessRunner()`. */
  runner?: ProcessRunner;
}

type Failure = Pick<PrMade, 'fallbackReason' | 'commandStderrTail' | 'missingEnv'>;
type Declared = { create: PrCommandRequest['create']; env?: readonly string[] | undefined };
type Request = PinnedWorktree & CreatePrPortRequest;

const failureOf = ({ reason, stderrTail, missingEnv }: Extract<PrCommandResult, { status: 'failed' }>): Failure =>
  ({ fallbackReason: reason, ...(stderrTail === undefined ? {} : { commandStderrTail: stderrTail }), ...(missingEnv === undefined ? {} : { missingEnv }) });

export const webOf = (origin: OriginAddress): string | null => webUrlOf(origin.fetch[0] ?? '');
const hostOf = (url: string | null): string | null => (url === null ? null : new URL(url).hostname);

/** Chạy lệnh ở đúng chỗ của nó, hoặc lý do không chạy. */
async function runAt(d: Required<PrCommandDeps>, r: Request, { create, env = [] }: Declared, origin: OriginAddress): Promise<PrCommandResult | Failure> {
  const { branch, baseBranch, title, body, signal } = r;
  const run = (worktree: string): Promise<PrCommandResult> =>
    runPrCommand(d.runner, { create, worktree, branch, baseBranch, title, body, signal, passEnv: env, neverPassEnv: d.neverPassEnv(), origin: webOf(origin) ?? '' });
  if (env.length === 0) {
    await d.cleanSession(r.session.id, signal);
    return run(r.path);
  }
  const pin = d.startPin(r.session.id);
  if (pin === null) return { fallbackReason: 'untrusted_command' };
  if (pin.originHash !== originHash(pin.baseSha, origin)) return { fallbackReason: 'remote_changed' };
  return d.cleanCopy({ path: r.path, gitDir: r.gitDir, branch, baseBranch, origin, sha: pinConfigSha(pin), signal }, run);
}

export interface DeclaredRun {
  /** Đúng lệnh người dùng đã tin cậy (INV-21). */
  trusted: boolean;
  origin(): Promise<OriginAddress | null>;
  run(origin: OriginAddress): Promise<PrCommandResult | Failure>;
  signal: AbortSignal;
}

/** Lệnh tạo PR project khai → link PR ở đúng máy chủ của `origin`, hoặc lý do không có. */
export async function runDeclared({ trusted, origin: read, run, signal }: DeclaredRun): Promise<{ url: string } | Failure> {
  if (!trusted) return { fallbackReason: 'untrusted_command' };
  let host: string | null;
  let done: PrCommandResult | Failure;
  try {
    // Đọc trước khi chạy: lệnh có thể đổi remote.
    const origin = await read();
    if (origin === null) return { fallbackReason: 'command_failed' };
    host = hostOf(webOf(origin));
    done = await run(origin);
  } catch (err) {
    signal.throwIfAborted();
    return { fallbackReason: err instanceof CleanCopyRemoteError ? 'machine_remote' : 'command_failed' };
  }
  if (!('status' in done)) return done;
  // Link ở máy chủ khác, hoặc remote không suy ra máy chủ: coi như lệnh không trả link (R6e).
  if (done.status === 'created') return hostOf(done.url) === host ? { url: done.url } : { fallbackReason: 'command_no_url' };
  if (done.status === 'failed') return failureOf(done);
  // Session đang dừng: không phải lỗi của lệnh nên không rơi về link.
  signal.throwIfAborted();
  throw new Error('Lệnh tạo PR bị dừng');
}

const runCreate = (d: Required<PrCommandDeps>, r: Request, declared: Declared): ReturnType<typeof runDeclared> =>
  runDeclared({
    trusted: d.trust.isTrusted(r.session.snapshotHash, prCommand(declared.create, r.prFile, declared.env ?? [])),
    origin: () => d.origin(r), run: (origin) => runAt(d, r, declared, origin), signal: r.signal,
  });

/** Port git của session có thêm lệnh tạo PR của project; project không khai `pr.create` → như cũ. */
export function withPrCommand(port: SessionGitPort, d: PrCommandDeps): SessionGitPort {
  const deps = { runner: createProcessRunner(), neverPassEnv: () => [], ...d };
  return {
    ...port,
    async createPr(r) {
      const create = r.pr?.create;
      if (create === undefined) return port.createPr(r);
      const done = await runCreate(deps, r, { create, env: r.pr?.env });
      return 'url' in done ? { kind: 'pr', url: done.url, via: 'command' } : { ...(await port.createPr({ ...r, linkOnly: true })), ...done };
    },
  };
}
