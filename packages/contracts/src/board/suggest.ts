// Khối gợi ý sprint trong câu trả lời của agent (F17 R49, AC-17-61): đọc khối rồi lọc theo bảng. Gợi ý chưa thành gì cho tới khi người dùng bấm
// nhận; đổ vào kế hoạch là việc của màn Lập sprint.
import { z } from 'zod';
import { redactSecrets } from '../redact.ts';
import { fencedBlocks, parseJson } from './block.ts';
import { type Card, CARD_LIMITS } from './card.ts';
import { DRAFT_LIMITS } from './draft.ts';
import { PLAN_MAX } from './plan.ts';

/** Tên của khối; bên trong là JSON theo `SuggestionSchema`. Đọc ở mọi câu trả lời kể từ lượt "Nhờ AI gợi ý" trong cùng chat; chỉ khối mới nhất dùng được, khối cũ hiện là đã có bản mới hơn. */
export const SUGGEST_FENCE = 'aidev-sprint';

const text = (max: number) => z.string().transform((s) => redactSecrets(s.trim())).pipe(z.string().min(1).max(max));
/** Số việc, ví dụ 12 của `WS-12`. */
const number = z.number().int().positive();
const CardNoteSchema = z.object({ number, reason: text(DRAFT_LIMITS.note) });
/**
 * `cards` xếp theo thứ tự nên làm. Khác khối thẻ nháp, khoá lạ được bỏ qua chứ không làm hỏng khối: agent có ghi người làm thì app không giữ lại
 * (R49). Mọi chữ giống khoá đã che.
 */
export const SuggestionSchema = z.object({
  goal: text(CARD_LIMITS.sprintGoal),
  cards: z.array(CardNoteSchema).min(1).max(PLAN_MAX),
  split: z.array(CardNoteSchema).max(PLAN_MAX).default([]),
  criteria: z.array(z.object({ number, add: z.array(text(CARD_LIMITS.criterion).pipe(z.string().regex(/^[^\r\n]*$/, 'single_line'))).min(1).max(CARD_LIMITS.criteria) })).max(PLAN_MAX).default([]),
});
export type Suggestion = z.infer<typeof SuggestionSchema>;

/** `unclosed`: câu trả lời bị dừng giữa chừng. `field`: chỗ sai trong khối, ví dụ `cards.2.reason` là lý do của thẻ thứ hai; rỗng = cả khối. */
export type SuggestionProblem = { reason: 'unclosed' | 'several' | 'not_json' } | { reason: 'field'; field: string };
export type SuggestionRead = { state: 'none' } | { state: 'broken'; problems: SuggestionProblem[] } | { state: 'ready'; suggestion: Suggestion };

const broken = (...problems: SuggestionProblem[]): SuggestionRead => ({ state: 'broken', problems });
/** Vị trí trong danh sách đếm từ 1, như người đọc. */
const fieldOf = (path: readonly PropertyKey[]): string => path.map((p) => (typeof p === 'number' ? p + 1 : String(p))).join('.');

export function readSuggestion(reply: string): SuggestionRead {
  const [block, ...rest] = fencedBlocks(reply, SUGGEST_FENCE);
  if (!block) return { state: 'none' };
  if (rest.length > 0) return broken({ reason: 'several' });
  if (!block.closed) return broken({ reason: 'unclosed' });
  const json = parseJson(block.body);
  if (!json) return broken({ reason: 'not_json' });
  const r = SuggestionSchema.safeParse(json.value);
  if (r.success) return { state: 'ready', suggestion: r.data };
  return broken(...[...new Set(r.error.issues.map((i) => fieldOf(i.path)))].map((field) => ({ reason: 'field' as const, field })));
}

type BoardCard = Pick<Card, 'number' | 'state' | 'criteria'>;
export interface CheckedSuggestion<C> {
  goal: string;
  /** Thẻ nên vào sprint, theo thứ tự agent xếp, mỗi thẻ một lần. */
  cards: { card: C; reason: string }[];
  split: { card: C; reason: string }[];
  /** Chỉ các điều kiện thẻ chưa có. */
  criteria: { card: C; add: string[] }[];
  /** Số thẻ bị bỏ, mỗi số một lần: không có trên bảng, hoặc không ở Backlog. */
  dropped: { number: number; reason: 'unknown' | 'not_backlog' }[];
}

/** Giữ lại các thẻ có thật và đang ở Backlog. `board`: mọi thẻ của project, để phân biệt số bịa với thẻ đã đi tiếp. */
export function checkSuggestion<C extends BoardCard>(s: Suggestion, board: readonly C[]): CheckedSuggestion<C> {
  const byNumber = new Map(board.map((c) => [c.number, c]));
  const dropped = new Map<number, 'unknown' | 'not_backlog'>();
  const keep = <T extends { number: number }>(items: readonly T[]): (T & { card: C })[] => {
    const seen = new Set<number>();
    return items.flatMap((item) => {
      const card = byNumber.get(item.number);
      if (card?.state !== 'backlog') dropped.set(item.number, card ? 'not_backlog' : 'unknown');
      if (card?.state !== 'backlog' || seen.has(item.number)) return [];
      seen.add(item.number);
      return [{ ...item, card }];
    });
  };
  const note = ({ card, reason }: { card: C; reason: string }) => ({ card, reason });
  const news = ({ card, add }: { card: C; add: string[] }) => ({ card, add: [...new Set(add)].filter((a) => !card.criteria.some((c) => c.trim() === a)) });
  const cards = keep(s.cards).map(note);
  const split = keep(s.split).map(note);
  const criteria = keep(s.criteria).map(news).filter((c) => c.add.length > 0);
  return { goal: s.goal, cards, split, criteria, dropped: [...dropped].map(([n, reason]) => ({ number: n, reason })) };
}
