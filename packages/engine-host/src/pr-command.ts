// Cách tạo PR thứ nhất (F10 R6, R6e; T-10-28): project khai `pr.create` thì so lệnh với tập đã tin cậy của snapshot (INV-21), làm sạch
// cây như trước khi chạy check, rồi chạy lệnh. Không ra PR → link mở trang của host kèm lý do, không thử `gh`.
import { type PrCommandRequest, type PrCommandResult, createProcessRunner, runPrCommand } from '@aidev/adapter-process';
import type { ProcessRunner } from '@aidev/contracts';
import type { CreatePrPortRequest, PinnedWorktree, PrMade, SessionGitPort } from '@aidev/kernel';
import { type RuntimeTrust, prCommand } from '@aidev/service-config';
import type { ChecksWiring } from './checks.ts';

export interface PrCommandDeps {
  trust: Pick<RuntimeTrust, 'isTrusted'>;
  cleanSession: ChecksWiring['cleanSession'];
  /** Mặc định `createProcessRunner()`. */
  runner?: ProcessRunner;
}

type Failure = Pick<PrMade, 'fallbackReason' | 'commandStderrTail'>;
type Request = PinnedWorktree & CreatePrPortRequest;

const failureOf = ({ reason, stderrTail }: Extract<PrCommandResult, { status: 'failed' }>): Failure =>
  ({ fallbackReason: reason, ...(stderrTail === undefined ? {} : { commandStderrTail: stderrTail }) });

async function runCreate(d: Required<PrCommandDeps>, r: Request, create: PrCommandRequest['create']): Promise<{ url: string } | Failure> {
  if (!d.trust.isTrusted(r.session.snapshotHash, prCommand(create))) return { fallbackReason: 'untrusted_command' };
  try {
    await d.cleanSession(r.session.id, r.signal);
  } catch {
    r.signal.throwIfAborted();
    return { fallbackReason: 'command_failed' };
  }
  const { path: worktree, branch, baseBranch, title, body, signal } = r;
  const done = await runPrCommand(d.runner, { create, worktree, branch, baseBranch, title, body, signal });
  if (done.status === 'created') return { url: done.url };
  if (done.status === 'failed') return failureOf(done);
  // Session đang dừng: không phải lỗi của lệnh nên không rơi về link.
  signal.throwIfAborted();
  throw new Error('Lệnh tạo PR bị dừng');
}

/** Port git của session có thêm lệnh tạo PR của project; project không khai `pr.create` → như cũ. */
export function withPrCommand(port: SessionGitPort, d: PrCommandDeps): SessionGitPort {
  const deps = { runner: createProcessRunner(), ...d };
  return {
    ...port,
    async createPr(r) {
      const create = r.pr?.create;
      if (create === undefined) return port.createPr(r);
      const done = await runCreate(deps, r, create);
      return 'url' in done ? { kind: 'pr', url: done.url, via: 'command' } : { ...(await port.createPr({ ...r, linkOnly: true })), ...done };
    },
  };
}
