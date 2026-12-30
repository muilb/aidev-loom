// Bản kế hoạch sprint đang soạn trên máy người lập (F17 §4.7, ADR-031). Chỉ giữ lựa chọn của kế hoạch: thẻ nào, thứ tự, người, cỡ, tên
// và ngày sprint. Nội dung thẻ luôn đọc từ bảng.
import { z } from 'zod';
import { IdSchema } from '../common.ts';
import { type Card, CARD_LIMITS, CardSizeSchema } from './card.ts';
import { type ReadyGap, readyGaps } from './moves.ts';

/** Số thẻ trong một bản kế hoạch: người phụ trách phải đọc và nhận được hết trong một lần (`ACCEPT_MAX`). */
export const PLAN_MAX = 100;

export const PlanItemSchema = z.strictObject({
  cardId: IdSchema,
  /** Bản thẻ người lập đã xem, hoặc bản do chính lần đưa đi vừa tạo ra (R41); bảng có bản khác thì dòng này "vừa đổi" (R38). */
  rev: z.number().int().positive(),
  assigneeId: IdSchema.nullable(),
  size: CardSizeSchema.nullable(),
});
export type PlanItem = z.infer<typeof PlanItemSchema>;

/** Đang soạn nên được để trống; lúc đưa đi mới phải đúng `SprintDraftSchema`. */
export const PlanSprintSchema = z.strictObject({
  name: z.string().max(CARD_LIMITS.sprintName), goal: z.string().max(CARD_LIMITS.sprintGoal),
  startsOn: z.iso.date().nullable(), endsOn: z.iso.date().nullable(),
});
export type PlanSprint = z.infer<typeof PlanSprintSchema>;

/** Thứ tự của `items` là thứ tự đưa đi, cũng là thứ tự trong cột "Sẵn sàng". */
export const SprintPlanSchema = z.strictObject({
  sprint: PlanSprintSchema,
  items: z.array(PlanItemSchema).max(PLAN_MAX).refine((items) => new Set(items.map((i) => i.cardId)).size === items.length, { message: 'duplicate_card' }),
});
export type SprintPlan = z.infer<typeof SprintPlanSchema>;

/** Thẻ như sẽ có sau khi đưa đi: bản trên bảng, với người và cỡ của kế hoạch. */
export const plannedCard = (card: Card, { assigneeId, size }: PlanItem): Card => ({ ...card, assigneeId, size });

/** `gone`: thẻ đã rời Backlog, bị huỷ hoặc không còn trên bảng. `changed`: có người vừa sửa thẻ, người lập phải xem lại. */
export type PlanItemState = { state: 'gone' } | { state: 'changed' | 'current'; gaps: ReadyGap[] };
/** Màn hình và engine cùng gọi hàm này. Thẻ đi được khi `current` và không còn `gaps`. */
export function planItemState(item: PlanItem, card: Card | undefined): PlanItemState {
  if (card?.state !== 'backlog') return { state: 'gone' };
  // Sprint được mở trong cùng lần đưa đi, nên không tính là mục còn thiếu.
  return { state: card.rev === item.rev ? 'current' : 'changed', gaps: readyGaps(plannedCard(card, item), true) };
}
