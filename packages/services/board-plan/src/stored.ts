// Chữ lưu trong `board_plan` ↔ kiểu của `contracts`. Chỉ file này biết hình dạng của kế hoạch và lần đưa đi (T-17-77).
import { type ApiInput, type BoardPlan, type PlanItem, type PlanSend, PlanSendSchema, type StationCommandInput, SprintPlanSchema } from '@aidev/contracts';
import type { BatchStep } from './batch.ts';

/** Các lệnh một lần đưa đi dùng; `input` đã qua cửa gửi (che secret). */
export type PlanCommand = { [N in 'sprint.open' | 'sprint.close' | 'card.update' | 'card.move']: { name: N; input: StationCommandInput<N> } }['sprint.open' | 'sprint.close' | 'card.update' | 'card.move'];
export type PlanStep = BatchStep<PlanCommand>;
export type Into = ApiInput<'board.plan.send'>['into'];

/** Lần đưa đi: `view` là phần màn hình thấy, còn lại để gửi tiếp đúng mã cũ sau khi mở lại app (R41). */
export interface StoredSend {
  view: PlanSend;
  /** Sprint mở xong thì đổi thành `open` với đúng sprint đó. */
  into: Into;
  /** Lệnh chưa có kết quả, theo thứ tự gửi. Xong lệnh nào thì bỏ lệnh đó, nên nội dung thẻ không nằm lại trên đĩa. */
  steps: PlanStep[];
  /** Dòng kế hoạch mà các lệnh trên được làm từ đó. `written`: `rev` này do chính lần đưa đi tạo ra. */
  planned: (PlanItem & { written: boolean })[];
}

function parsed(json: string | null): unknown {
  try {
    return json === null ? null : JSON.parse(json);
  } catch {
    return null;
  }
}

/** Không đọc được (hỏng, hoặc của app bản khác) → `null`. */
export const planOf = (json: string | null): BoardPlan['plan'] | null => SprintPlanSchema.safeParse(parsed(json)).data ?? null;
export const sendOf = (json: string | null): BoardPlan['send'] => PlanSendSchema.safeParse((parsed(json) as Partial<StoredSend> | null)?.view).data ?? null;
/** Như `sendOf`, kèm các lệnh. Nội dung lệnh được kiểm lại ở cửa gửi. */
export function storedSend(json: string | null): StoredSend | null {
  const view = sendOf(json);
  const { into, steps, planned } = (parsed(json) ?? {}) as Partial<StoredSend>;
  return view && into && Array.isArray(steps) && Array.isArray(planned) ? { view, into, steps, planned } : null;
}
const withView = (json: string | null, view: PlanSend): string => JSON.stringify({ ...(parsed(json) as object), view });
/** Lần đang gửi dở → đang dừng; `null` = không phải lần đang gửi. */
export function halted(json: string | null): string | null {
  const view = sendOf(json);
  return view?.state === 'sending' ? withView(json, { ...view, state: 'stopped' }) : null;
}
/**
 * Vừa nối lại trạm mà lần đưa đi còn dở: máy này nay có mã mới, nên trạm không nhận ra lệnh cũ từng mất câu trả lời (R41). Ghi lý do để
 * màn hình nhắc xem lại thẻ; `null` = không có gì dở.
 */
export function rejoined(json: string | null): string | null {
  const view = sendOf(json);
  return view?.state === 'stopped' && storedSend(json)?.steps.length ? withView(json, { ...view, reason: 'not_joined' }) : null;
}
