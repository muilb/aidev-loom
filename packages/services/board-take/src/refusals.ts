// Thẻ mà trạm hoặc app từ chối khi máy tự bắt đầu (F17 R14, AC-17-37): thử lại cách nhau 30 giây, ba lần liên tiếp thì bỏ qua thẻ đó.
import { ApiFailure, BOARD_ERROR_REASONS, type CardLocalSchema, REWORK_BLOCKS } from '@aidev/contracts';
import { undelivered } from '@aidev/service-station-link';
import type { TakeCard } from './take-rules.ts';

export type StartRefused = NonNullable<ReturnType<typeof CardLocalSchema.parse>['startRefused']>;
type CardAt = Pick<TakeCard, 'cardId' | 'rev'>;

const RETRY_MS = 30_000;
const LIMIT = 3;

/**
 * Câu trả lời dứt khoát về thẻ này. Mất nối, trạm lỗi, bị hỏi chậm lại, hay còn phải chờ PR thì chưa phải từ chối. Thẻ vừa bị trả lại ở máy khác (`returned`)
 * thì đã mất lần nhận nên tự ra khỏi danh sách; nhận lại là máy lấy được ngay.
 */
const isRefusal = (err: unknown): err is ApiFailure =>
  err instanceof ApiFailure && !undelivered(err) && err.error.reason !== 'too_many_attempts' && !REWORK_BLOCKS.some((b) => b === err.error.reason) && err.error.details?.returned === undefined;

/** Chỉ nhớ trong lúc app chạy: mở lại app thì xét lại từ đầu. `retry`: tới lượt thử lại. */
export function createRefusals(retry: () => void) {
  const found = new Map<string, { projectId: string; rev: number; times: number; reason: StartRefused }>();
  let resting: ReturnType<typeof setTimeout> | undefined;
  let last = '';
  /** Số bản khác là thẻ đã đổi: đếm lại từ đầu. */
  const of = ({ cardId, rev }: CardAt) => (found.get(cardId)?.rev === rev ? found.get(cardId) : undefined);

  return {
    skipped(card: CardAt): StartRefused | undefined {
      const r = of(card);
      return r && r.times >= LIMIT ? r.reason : undefined;
    },
    /** Đang đợi tới lượt thử lại đúng thẻ này. */
    resting: ({ cardId, rev }: CardAt): boolean => resting !== undefined && last === `${cardId}:${rev}`,
    async attempt(card: TakeCard, start: () => Promise<unknown>): Promise<'started' | 'retry' | 'skipped'> {
      try {
        await start();
      } catch (err) {
        if (!isRefusal(err)) throw err;
        const times = (of(card)?.times ?? 0) + 1;
        found.set(card.cardId, { projectId: card.projectId, rev: card.rev, times, reason: BOARD_ERROR_REASONS.find((r) => r === err.error.reason) ?? 'other' });
        if (times >= LIMIT) return 'skipped';
        clearTimeout(resting);
        last = `${card.cardId}:${card.rev}`;
        resting = setTimeout(() => {
          resting = undefined;
          retry();
        }, RETRY_MS);
        resting.unref();
        return 'retry';
      }
      return 'started';
    },
    /** Bỏ hết, trả các thẻ đang bị bỏ qua. */
    clear(): { projectId: string; cardId: string }[] {
      clearTimeout(resting);
      resting = undefined;
      const skipped = [...found].filter(([, r]) => r.times >= LIMIT).map(([cardId, { projectId }]) => ({ projectId, cardId }));
      found.clear();
      return skipped;
    },
  };
}
