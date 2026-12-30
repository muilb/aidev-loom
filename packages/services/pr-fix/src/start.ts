// Giao agent sửa theo góp ý đã chọn (F10 R14, INV-10; T-10-39). Chỉ chạy từ lệnh `pr.feedback.start` của màn hình. Đọc lại PR ngay
// trước khi giao, rồi so với bản người dùng đã xem: khác thì không tạo gì.
import { ApiFailure, type ApiParsedInput, apiError, BudgetSchema, prFeedbackRequest, type PrFeedbackTarget, type PrContinues, type SessionDetail } from '@aidev/contracts';
import type { Emit, SessionRow } from '@aidev/kernel';
import { type FeedbackPort, type FixPr, type FixTargetPort, savedJson, type StopsPort } from './ports.ts';

export interface PrFixInput {
  /** Session nguồn: session đẩy gần nhất lên PR. */
  sessionId: string;
  request: string;
  /** Như session gốc; vắng = theo mặc định, như `session.fork`. */
  budget?: ApiParsedInput<'session.fork'>['budget'];
  /** Commit để tách; null = commit app đẩy lần gần nhất. */
  sha: string | null;
  /** Có = đẩy tiếp vào PR cũ (R8b). */
  continues: PrContinues | null;
}
/** Tách session như `session.fork`. `onCreated` chạy trong cùng transaction với việc ghi session. */
export type PrFixPort = (input: PrFixInput, onCreated: (sessionId: string, emit: Emit) => void) => Promise<SessionDetail>;

const conflict = (reason: string): never => {
  throw new ApiFailure(apiError('conflict', 'Chưa giao được góp ý', { reason }));
};
/** Mã của lệnh: không đọc được PR thì chỉ có một mã, dù vì lý do nào. */
const reasonOf = (r: NonNullable<PrFeedbackTarget['newPrReason']>): string => (r === 'gh_missing' || r === 'host_unsupported' ? 'pr_unreadable' : r);

export interface PrStartDeps {
  feedback: FeedbackPort;
  target: FixTargetPort;
  fork: PrFixPort;
  stops: StopsPort;
}

export function createPrStart({ feedback, target, fork, stops }: PrStartDeps) {
  /** PR đang trong lúc giao: hai lần bấm liền nhau không tạo hai session. */
  const starting = new Set<string>();

  async function give(pr: FixPr, input: ApiParsedInput<'pr.feedback.start'>): Promise<SessionDetail> {
    const { headSha, items, note = '', frameId } = input;
    const newPr = input.newPr === true;
    const stopsBefore = stops();
    await feedback.refresh(pr);
    const watch = feedback.latest(pr.prUrl);
    const to = await target({ ...pr, watch, runningSessionId: feedback.running(pr.prUrl) });
    const block = newPr ? to.blockNewPr : to.blockContinue;
    if (block) conflict(block.reason);
    const reading = watch?.reading ?? null;
    const now = new Map(reading?.items.map((i) => [i.id, i.contentHash]));
    if ((reading?.headSha ?? null) !== headSha || items.some((i) => now.get(i.id) !== i.contentHash)) conflict('feedback_changed');
    if (!newPr && to.newPrReason) conflict(reasonOf(to.newPrReason));

    const origin: SessionRow = feedback.origin(pr.sessionId);
    const { text, problems } = prFeedbackRequest({ request: origin.request ?? '', note, items: reading?.items ?? [], selected: new Set(items.map((i) => i.id)), frameId });
    if (problems.length > 0) throw new ApiFailure(apiError('validation_failed', 'Yêu cầu vượt giới hạn', { fieldErrors: { request: problems[0]?.reason ?? 'empty' } }));
    const limits = BudgetSchema.safeParse(savedJson(origin.budgetJson)).data;
    const budget = limits ? { tokens: limits.tokens, turns: limits.turns, ...(limits.minutes === null ? {} : { minutes: limits.minutes }) } : undefined;
    // Không sửa tiếp được thì tách từ commit của app: commit cuối của PR có thể không có ở máy, hoặc mang `.aidev/` chưa ai xem.
    const sha = to.newPrReason === null ? headSha : null;
    const continues = newPr || !reading ? null : { prUrl: pr.prUrl, branch: reading.branch, sha: reading.headSha };
    return fork({ sessionId: pr.sessionId, request: text, budget, sha, continues }, (sessionId, emit) => {
      // Ném lỗi ở đây thì cả session vừa ghi cũng bị huỷ. Bấm "Dừng hết" sau chỗ này thì đã thấy session để huỷ.
      if (stops() !== stopsBefore) conflict('stopped_all');
      feedback.give(sessionId, pr.prUrl, items);
      emit({ type: 'pr_feedback_given', actor: 'user', sessionId, payload: { prUrl: pr.prUrl, sessionId, count: items.length, newPr } });
    });
  }

  return async (input: ApiParsedInput<'pr.feedback.start'>): Promise<SessionDetail> => {
    const pr = feedback.prOf(input.sessionId);
    if (!pr) throw new ApiFailure(apiError('not_found', 'Session này không có PR do máy này tạo', { reason: 'no_pr' }));
    if (starting.has(pr.prUrl)) conflict('fix_running');
    starting.add(pr.prUrl);
    try {
      return await give(pr, input);
    } finally {
      starting.delete(pr.prUrl);
    }
  };
}
