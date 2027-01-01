// Cách tạo PR thứ nhất (F10 R6, R6e; T-10-28): project khai `pr.create` thì so lệnh với tập đã tin cậy của snapshot (INV-21), làm sạch
// cây như trước khi chạy check, rồi chạy lệnh. Lệnh lấy từ snapshot, không đọc lại file trong worktree. Không ra PR → link mở trang của host kèm lý do, không thử `gh`.
import { type PrCommandRequest, type PrCommandResult, createProcessRunner, runPrCommand } from '@aidev/adapter-process';
import { type ProcessRunner, webUrlOf } from '@aidev/contracts';
import type { CreatePrPortRequest, PinnedWorktree, PrMade, SessionGitPort } from '@aidev/kernel';
import { type RuntimeTrust, prCommand } from '@aidev/service-config';
import type { ChecksWiring } from './checks.ts';

export interface PrCommandDeps {
  trust: Pick<RuntimeTrust, 'isTrusted'>;
  cleanSession: ChecksWiring['cleanSession'];
  /** URL của `origin`, để chỉ nhận link PR cùng máy chủ với repo. */
  remoteUrl(at: PinnedWorktree): Promise<string>;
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

async function runCreate(d: Required<PrCommandDeps>, r: Request, { create, env = [] }: Declared): Promise<{ url: string } | Failure> {
  if (!d.trust.isTrusted(r.session.snapshotHash, prCommand(create, r.prFile, env))) return { fallbackReason: 'untrusted_command' };
  let host: string | null;
  try {
    // Đọc trước khi chạy: lệnh có thể đổi remote.
    host = hostOf(webUrlOf(await d.remoteUrl(r)));
    await d.cleanSession(r.session.id, r.signal);
  } catch {
    r.signal.throwIfAborted();
    return { fallbackReason: 'command_failed' };
  }
  const { path: worktree, branch, baseBranch, title, body, signal } = r;
  const done = await runPrCommand(d.runner, { create, worktree, branch, baseBranch, title, body, signal, passEnv: env, neverPassEnv: d.neverPassEnv() });
  // Link ở máy chủ khác, hoặc remote không suy ra máy chủ: coi như lệnh không trả link (R6e).
  if (done.status === 'created') return hostOf(done.url) === host ? { url: done.url } : { fallbackReason: 'command_no_url' };
  if (done.status === 'failed') return failureOf(done);
  // Session đang dừng: không phải lỗi của lệnh nên không rơi về link.
  signal.throwIfAborted();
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
