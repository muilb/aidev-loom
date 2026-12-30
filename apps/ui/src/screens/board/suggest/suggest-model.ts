// Gợi ý sprint của AI (F17 R49; T-17-90), hàm thuần: tìm khối trong hội thoại, đổ vào kế hoạch, thêm điều kiện xong vào thẻ.
import { type Card, CARD_LIMITS, type CardDraft, type CheckedSuggestion, readSuggestion, splitDraftMessage, SUGGEST_FENCE, type SprintPlan, type SuggestionRead } from '@aidev/contracts';
import { addCards } from '../plan/plan-model.ts';

type Checked = CheckedSuggestion<Card>;
/** Khối đọc được trong một câu trả lời. `rest`: câu trả lời bỏ khối ra; vắng khi khối hỏng, để người dùng còn xem chữ gốc. */
export interface SuggestReply {
  read: Exclude<SuggestionRead, { state: 'none' }>;
  rest?: string;
  /** Khối mới nhất của chat; khối cũ chỉ để xem. */
  latest: boolean;
}

const BLOCK = new RegExp(`^ {0,3}(\`{3,}|~{3,})[ \\t]*${SUGGEST_FENCE}[^\`\\n]*\\n[\\s\\S]*?^ {0,3}\\1[\`~]*[ \\t]*$`, 'm');
/** Khối ví dụ nằm trong khối mã khác thì không cắt nhầm được: cắt xong mà vẫn còn khối thì để nguyên chữ. */
function withoutBlock(text: string): string {
  const rest = text.replace(BLOCK, '');
  return readSuggestion(rest).state === 'none' ? rest.trim() : text;
}

/**
 * Câu trả lời nào có khối gợi ý, theo khoá dòng. Chỉ đọc sau tin "Nhờ AI gợi ý", kể cả khi người dùng nhắn tiếp để sửa gợi ý; tin có phần kèm
 * loại khác thì thôi.
 */
export function suggestReplies(rows: readonly { kind: string; key: string; text?: string }[]): Map<string, SuggestReply> {
  const found = new Map<string, SuggestReply>();
  let asked = false;
  for (const { kind, key, text = '' } of rows) {
    if (kind === 'user') asked = (splitDraftMessage(text)?.kind ?? (asked ? 'sprint-suggestion' : null)) === 'sprint-suggestion';
    if (kind !== 'text' || !asked) continue;
    const read = readSuggestion(text);
    if (read.state === 'none') continue;
    for (const [k, old] of found) found.set(k, { ...old, latest: false });
    found.set(key, { read, latest: true, ...(read.state === 'ready' && { rest: withoutBlock(text) }) });
  }
  return found;
}

/** Kế hoạch theo gợi ý: đúng thứ tự, mục tiêu mới. Thẻ đã có trong kế hoạch thì giữ người, cỡ và bản đã xem; tên và ngày sprint giữ nguyên. */
export function fillPlan(plan: SprintPlan, { goal, cards }: Pick<Checked, 'goal' | 'cards'>): SprintPlan {
  const old = new Map(plan.items.map((i) => [i.cardId, i]));
  const next = addCards({ sprint: { ...plan.sprint, goal }, items: [] }, cards.map((c) => c.card));
  return { ...next, items: next.items.map((i) => old.get(i.cardId) ?? i) };
}

/** Kế hoạch đang đúng thứ tự và mục tiêu của gợi ý; người và cỡ thì người lập tự đặt. */
export const isFilled = (plan: SprintPlan, { goal, cards }: Pick<Checked, 'goal' | 'cards'>): boolean =>
  plan.sprint.goal === goal && plan.items.length === cards.length && plan.items.every((i, at) => i.cardId === cards[at]?.card.id);

/** Phần sẽ mất nếu thay kế hoạch: thẻ đã chọn, hoặc mục tiêu đã gõ. */
export const hasWork = ({ items, sprint }: SprintPlan): boolean => items.length > 0 || sprint.goal.trim() !== '';

/** Các điều kiện còn vừa trần của thẻ; phần thừa trả riêng để nói ra. */
export function fitCriteria(card: Pick<Card, 'criteria'>, add: readonly string[]): { fit: string[]; over: number } {
  const fit = add.slice(0, Math.max(0, CARD_LIMITS.criteria - card.criteria.length));
  return { fit, over: add.length - fit.length };
}
/** Bản thẻ sẽ lưu: chỉ điều kiện xong khác đi. */
export const withCriteria = ({ title, request, criteria, workflow, size, mode, assigneeId }: Card, add: readonly string[]): CardDraft =>
  ({ title, request, criteria: [...criteria, ...add], workflow, size, mode, assigneeId });
