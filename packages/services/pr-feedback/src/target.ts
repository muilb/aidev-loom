// Nơi phần sửa được đẩy lên nếu giao bây giờ (F10 R8b, R14; T-10-39): bốn điều kiện để sửa tiếp trong PR, và lý do chưa giao được.
import { type Db, isOwnBranch, type PrFeedbackTarget, type PrReadError, WorkspacePinSchema } from '@aidev/contracts';
import { readSessionRow } from '@aidev/kernel';
import { type PrRef, type PrWatch, savedJson } from './store.ts';
import type { PrTargetPort } from './view.ts';

type Reason = PrFeedbackTarget['newPrReason'];
/** Máy này không bao giờ đọc được PR đó (R15): không cần đọc lại, luôn mở PR mới. */
const NEVER_READ = (['gh_missing', 'host_unsupported'] as const satisfies readonly PrReadError[]);
export const neverReadable = (error: PrReadError | null): (typeof NEVER_READ)[number] | null => NEVER_READ.find((e) => e === error) ?? null;

export interface PrTargetDeps {
  db: Db;
  /** Thẻ đang "Chờ review" với PR này; null = không có, hoặc máy không nối bảng việc. */
  cardInReview(pr: PrRef): Promise<string | null>;
}

/** Điều kiện đầu tiên không đạt, xét theo thứ tự ở R8b. */
function missing(db: Db, { sessionId, watch }: PrRef & { watch: PrWatch | null }): Reason {
  const never = neverReadable(watch?.error ?? null);
  if (never || !watch?.reading) return never;
  const { state, fork, branch } = watch.reading;
  if (state !== 'open') return 'pr_not_open';
  const pin = WorkspacePinSchema.safeParse(savedJson(readSessionRow(db, sessionId)?.workspacePinJson)).data;
  if (fork || !pin || !isOwnBranch(branch, pin.user)) return 'pr_not_own_branch';
  return watch.newPrReason;
}

export function createPrTarget({ db, cardInReview }: PrTargetDeps): PrTargetPort {
  return async ({ runningSessionId, ...pr }) => {
    const newPrReason = missing(db, pr);
    if (runningSessionId !== null) {
      const block = { reason: 'fix_running', sessionId: runningSessionId } as const;
      return { newPrReason, blockContinue: block, blockNewPr: block };
    }
    // Lần đọc gần nhất hỏng thì điều kiện có thể đã đổi: phải đọc lại được, không tự chuyển sang PR mới.
    if (neverReadable(pr.watch?.error ?? null) === null && (!pr.watch?.reading || pr.watch.error !== null)) {
      const block = { reason: 'pr_unreadable' } as const;
      return { newPrReason, blockContinue: block, blockNewPr: block };
    }
    const cardId = await cardInReview(pr);
    return { newPrReason, blockContinue: null, blockNewPr: cardId === null ? null : { reason: 'card_in_review', cardId } };
  };
}
