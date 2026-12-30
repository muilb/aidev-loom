// Nối góp ý trên PR (F10 R11, R12; ADR-030; T-10-37): lịch đọc của `service-pr-feedback` với bộ đọc PR của `adapters/git`.
import type { GitWorkspace } from '@aidev/adapter-git';
import { type Db, WorkspacePinSchema } from '@aidev/contracts';
import { forkBase, type HandlerRegistrar, readSessionRow } from '@aidev/kernel';
import { type PrFeedbackDeps, type PrTargetPort, type ReadPrPort, registerPrFeedbackHandlers } from '@aidev/service-pr-feedback';
import { createProjectStore } from '@aidev/service-project';

/** Đọc một PR do bước `git.pr` tạo; commit app đẩy lần gần nhất và branch base lấy từ session đẩy gần nhất. */
export function prReader({ workspace, db }: { workspace: Pick<GitWorkspace, 'watchPr'>; db: Db }): ReadPrPort {
  const projects = createProjectStore(db);
  return async ({ projectId, prUrl, sessionId }, signal) => {
    const repo = projects.getActive(projectId)?.path;
    const row = readSessionRow(db, sessionId);
    if (repo === undefined || !row || row.workspacePinJson === null) return { error: 'failed', rate: null };
    const pin = WorkspacePinSchema.parse(JSON.parse(row.workspacePinJson));
    return workspace.watchPr({ repo, prUrl, pushedSha: forkBase(db, row, pin.baseSha), baseBranch: pin.baseBranch, signal });
  };
}

/** Chưa kiểm được PR có sửa tiếp được không (T-10-39) thì chưa cho giao. */
const notYet: PrTargetPort = () => ({ newPrReason: null, blockContinue: { reason: 'pr_unreadable' }, blockNewPr: { reason: 'pr_unreadable' } });

export interface PrFeedbackWiring extends Pick<PrFeedbackDeps, 'every' | 'onError'> {
  workspace: Pick<GitWorkspace, 'watchPr'>;
  onClose?: ((stop: () => void) => void) | undefined;
}

export function prFeedbackRegistrar({ workspace, every, onError, onClose }: PrFeedbackWiring): HandlerRegistrar {
  return (r) => {
    const wired = registerPrFeedbackHandlers(r, { read: prReader({ workspace, db: r.services.db }), target: notYet, every, onError });
    onClose?.(wired.stop);
  };
}
