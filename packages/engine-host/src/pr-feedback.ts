// Nối góp ý trên PR (F10 R11, R12; ADR-030; T-10-37, T-10-39): lịch đọc của `service-pr-feedback` với bộ đọc PR của `adapters/git`, lệnh giao sửa với `forkSession` của lõi.
import type { GitWorkspace } from '@aidev/adapter-git';
import { type Db, WorkspacePinSchema } from '@aidev/contracts';
import { forkBase, forkSession, type HandlerRegistrar, readSessionRow, runtimeOf } from '@aidev/kernel';
import { createPrTarget, type PrFeedbackDeps, type PrFixPort, type PrTargetDeps, type ReadPrPort, registerPrFeedbackHandlers } from '@aidev/service-pr-feedback';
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

function fixPort(r: Parameters<HandlerRegistrar>[0]): PrFixPort | undefined {
  const rt = runtimeOf(r.services);
  return rt && (({ sha, continues, ...input }, onCreated) => forkSession(r.services, rt, r.publish.bind(r), input, { sha, continues, onCreated }));
}

export interface PrFeedbackWiring extends Pick<PrFeedbackDeps, 'every' | 'onError'> {
  workspace: Pick<GitWorkspace, 'watchPr'>;
  cardInReview: PrTargetDeps['cardInReview'];
  onClose?: ((stop: () => void) => void) | undefined;
}

export function prFeedbackRegistrar({ workspace, cardInReview, every, onError, onClose }: PrFeedbackWiring): HandlerRegistrar {
  return (r) => {
    const { db } = r.services;
    const wired = registerPrFeedbackHandlers(r, { read: prReader({ workspace, db }), target: createPrTarget({ db, cardInReview }), fork: fixPort(r), every, onError });
    onClose?.(wired.stop);
  };
}
