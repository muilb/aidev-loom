// Cách hỏi Jev chung của bước `review` (F07 R5, R9): chỉ câu Jev được phép quyết và đủ ngưỡng mới tính là "có".
import type { DecisionAsk, DecisionOutcome } from '@aidev/contracts';
import type { StepContext } from '@aidev/kernel';

/** Chỉ hai điểm của bước `review`: hàm này đứng trong danh sách nơi được hỏi Jev (INV-15), không cho điểm khác đi nhờ. */
export interface YesAsk extends Omit<DecisionAsk, 'rule' | 'onUncertain'> {
  readonly point: 'review.finding_resolved' | 'review.same_finding';
}

/** Jev tắt, hết lượt của session, lỗi hay hết giờ: hỏi thêm câu nào trong vòng này cũng chỉ tốn thời gian chờ. */
const CLOSED = new Set(['disabled', 'budget', 'error', 'timeout']);
const closed = (o: DecisionOutcome | null): boolean =>
  o === null || ('cause' in o && o.cause !== undefined && CLOSED.has(o.cause));
const isYes = (o: DecisionOutcome | null | undefined): boolean =>
  o?.kind === 'decided' && o.cause === undefined && o.label === 'yes';

/**
 * Hỏi câu đầu trước, rồi các câu còn lại cùng lúc: câu đầu cho biết Jev không trả lời được thì thôi, lịch sử chỉ có
 * một dòng thay vì mỗi câu một dòng. `yes[i]`: Jev nói có cho câu `i`; `open`: còn hỏi tiếp được trong vòng này không.
 */
export async function askYes(
  ctx: Pick<StepContext<unknown>, 'decide' | 'signal'>, asks: readonly YesAsk[],
): Promise<{ yes: boolean[]; open: boolean }> {
  const one = async (a: YesAsk): Promise<DecisionOutcome | null> => {
    try {
      return await ctx.decide.ask({ ...a, rule: {}, onUncertain: 'safe' }, ctx.signal);
    } catch {
      return null; // gợi ý hỏng không được làm hỏng bước review
    }
  };
  const [head, ...rest] = asks;
  if (!head) return { yes: [], open: true };
  const first = await one(head);
  const out = closed(first) || ctx.signal.aborted ? [first] : [first, ...(await Promise.all(rest.map(one)))];
  return { yes: asks.map((_, i) => isYes(out[i])), open: !out.some(closed) };
}
