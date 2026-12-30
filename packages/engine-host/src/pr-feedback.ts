// Nối góp ý trên PR (F10 R11, R12; ADR-030; T-10-37, T-10-39): lịch đọc của `service-pr-feedback` với bộ đọc PR của `adapters/git`,
// `service-pr-fix` với góp ý đã lưu và `forkSession` của lõi.
import type { GitWorkspace } from '@aidev/adapter-git';
import { type Db, WorkspacePinSchema } from '@aidev/contracts';
import { forkBase, forkSession, type HandlerRegistrar, readSessionRow, runtimeOf } from '@aidev/kernel';
import type { ReworkPort } from '@aidev/service-board';
import { type PrFeedbackDeps, type ReadPrPort, registerPrFeedbackHandlers } from '@aidev/service-pr-feedback';
import { createPrTarget, type PrFixPort, type PrTargetDeps, registerPrFixHandlers, type StopsPort } from '@aidev/service-pr-fix';
import { createProjectStore } from '@aidev/service-project';
import { reworkPort } from './rework-port.ts';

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
  return rt && (async ({ sha, continues, ...input }, onCreated) => (await forkSession(r.services, rt, r.publish.bind(r), input, { sha, continues, onCreated })).session);
}

/** Nối hai gói với nhau: màn góp ý hỏi `service-pr-fix` có giao được không, lệnh giao dùng góp ý đã lưu. Trả hàm dừng. */
export function connectPrFeedback(r: Parameters<HandlerRegistrar>[0], { cardInReview, fork, stops, onRework, ...deps }: Omit<PrFeedbackDeps, 'target'> & { onRework?: ((port: ReworkPort) => void) | undefined } & Pick<PrTargetDeps, 'cardInReview'> & { fork: PrFixPort | undefined; stops: StopsPort }): () => void {
  const target = createPrTarget({ db: r.services.db, cardInReview });
  const { stop, source } = registerPrFeedbackHandlers(r, { ...deps, target });
  registerPrFixHandlers(r, { feedback: source, target, fork, stops });
  onRework?.(reworkPort({ db: r.services.db, now: () => r.services.now(), source }));
  return stop;
}

export interface PrFeedbackWiring extends Pick<PrFeedbackDeps, 'every' | 'onError'> {
  workspace: Pick<GitWorkspace, 'watchPr'>;
  cardInReview: PrTargetDeps['cardInReview'];
  stops: StopsPort;
  /** Nhận cổng PR cho lần sửa của thẻ (F17 R23). */
  onRework?: ((port: ReworkPort) => void) | undefined;
  onClose?: ((stop: () => void) => void) | undefined;
}

export function prFeedbackRegistrar({ workspace, cardInReview, stops, onRework, every, onError, onClose }: PrFeedbackWiring): HandlerRegistrar {
  return (r) => {
    const stop = connectPrFeedback(r, { read: prReader({ workspace, db: r.services.db }), cardInReview, fork: fixPort(r), stops, onRework, every, onError });
    onClose?.(stop);
  };
}
