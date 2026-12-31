// PR của một lần sửa sau review (F17 R23, R23c; F10 R8b; T-10-41): `service-board` hỏi góp ý đã lưu của `service-pr-feedback` qua đây, hai
// gói không import nhau.
import type { Db } from '@aidev/contracts';
import type { ReworkPort } from '@aidev/service-board';
import type { PrFeedbackWired } from '@aidev/service-pr-feedback';
import { createPrTarget } from '@aidev/service-pr-fix';

export function reworkPort({ db, now, source }: { db: Db; now: () => number; source: PrFeedbackWired['source'] }): ReworkPort {
  // Thẻ đang hỏi đã rời "Chờ review", nên không tra thẻ: tra là đọc lại bảng ngay trong lúc bảng đang được đọc.
  const target = createPrTarget({ db, cardInReview: () => Promise.resolve(null) });
  /** Lần thử đọc gần nhất, kể cả lần hỏng. */
  const tried = new Map<string, number>();
  return {
    async look(sessionId) {
      const pr = source.prOf(sessionId);
      if (!pr) return null;
      const watch = source.latest(pr.prUrl);
      const { newPrReason, blockContinue } = await target({ ...pr, watch, runningSessionId: source.running(pr.prUrl) });
      return {
        prUrl: pr.prUrl, newPrReason, headSha: watch?.reading?.headSha ?? null, branch: watch?.reading?.branch ?? null, foreign: watch?.foreign ?? null,
        block: blockContinue === null || blockContinue.reason === 'card_in_review' ? null : blockContinue.reason,
      };
    },
    async refresh(sessionId, maxAgeMs) {
      const pr = source.prOf(sessionId);
      if (!pr) return;
      const last = Math.max(tried.get(pr.prUrl) ?? 0, source.latest(pr.prUrl)?.readAt ?? 0);
      if (maxAgeMs > 0 && now() - last < maxAgeMs) return;
      tried.set(pr.prUrl, now());
      await source.refresh(pr);
    },
  };
}
