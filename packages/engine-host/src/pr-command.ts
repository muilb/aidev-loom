// Cách tạo PR thứ nhất (F10 R6, R6e; T-10-28): project khai `pr.create` thì so lệnh với tập đã tin cậy của snapshot (INV-21), làm sạch
// cây như trước khi chạy check, rồi chạy lệnh. Lệnh lấy từ snapshot, không đọc lại file trong worktree. Không ra PR → link mở trang của host kèm lý do, không thử `gh`.
// Project khai `pr.env` (T-10-52) → lệnh nhận biến của máy nên chạy từ bản sạch ở commit cấu hình, không chạy trong worktree.
import { type PrCommandRequest, type PrCommandResult, createProcessRunner, runPrCommand } from '@aidev/adapter-process';
import { type ProcessRunner, webUrlOf } from '@aidev/contracts';
import type { CreatePrPortRequest, PinnedWorktree, PrMade, SessionGitPort } from '@aidev/kernel';
import { type RuntimeTrust, prCommand } from '@aidev/service-config';
import type { ChecksWiring } from './checks.ts';
import type { PrCopyRequest } from './pr-clean-copy.ts';

export interface PrCommandDeps {
  trust: Pick<RuntimeTrust, 'isTrusted'>;
  cleanSession: ChecksWiring['cleanSession'];
  /** URL của `origin`, để chỉ nhận link PR cùng máy chủ với repo. */
  remoteUrl(at: PinnedWorktree): Promise<string>;
  /** Commit mà lệnh có `pr.env` chạy từ đó; null = không biết, không chạy. */
  reviewedCommit(sessionId: string): string | null;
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

const hostOf = (url: string | null): string | null => (url === null ? null : new URL(url).hostname);

/** Chạy lệnh ở đúng chỗ của nó. Null = không biết commit cấu hình nên không chạy. */
async function runAt(d: Required<PrCommandDeps>, r: Request, { create, env = [] }: Declared, originUrl: string): Promise<PrCommandResult | null> {
  const { branch, baseBranch, title, body, signal } = r;
  const run = (worktree: string): Promise<PrCommandResult> =>
    runPrCommand(d.runner, { create, worktree, branch, baseBranch, title, body, signal, passEnv: env, neverPassEnv: d.neverPassEnv(), origin: webUrlOf(originUrl) ?? '' });
  if (env.length === 0) {
    await d.cleanSession(r.session.id, signal);
    return run(r.path);
  }
  const sha = d.reviewedCommit(r.session.id);
  return sha === null ? null : d.cleanCopy({ path: r.path, gitDir: r.gitDir, branch, baseBranch, originUrl, sha, signal }, run);
}

async function runCreate(d: Required<PrCommandDeps>, r: Request, declared: Declared): Promise<{ url: string } | Failure> {
  if (!d.trust.isTrusted(r.session.snapshotHash, prCommand(declared.create, r.prFile, declared.env ?? []))) return { fallbackReason: 'untrusted_command' };
  let host: string | null;
  let done: PrCommandResult | null;
  try {
    // Đọc trước khi chạy: lệnh có thể đổi remote.
    const originUrl = await d.remoteUrl(r);
    host = hostOf(webUrlOf(originUrl));
    done = await runAt(d, r, declared, originUrl);
  } catch {
    r.signal.throwIfAborted();
    return { fallbackReason: 'command_failed' };
  }
  if (done === null) return { fallbackReason: 'untrusted_command' };
  // Link ở máy chủ khác, hoặc remote không suy ra máy chủ: coi như lệnh không trả link (R6e).
  if (done.status === 'created') return hostOf(done.url) === host ? { url: done.url } : { fallbackReason: 'command_no_url' };
  if (done.status === 'failed') return failureOf(done);
  // Session đang dừng: không phải lỗi của lệnh nên không rơi về link.
  r.signal.throwIfAborted();
  throw new Error('Lệnh tạo PR bị dừng');
}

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
