// Chữ lưu trong `board_plan` ↔ kiểu của `contracts`. Chỉ file này biết hình dạng của kế hoạch và lần đưa đi (T-17-77).
import { type BoardPlan, PlanSendSchema, SprintPlanSchema } from '@aidev/contracts';

/** Lần đưa đi: `view` là phần màn hình thấy. T-17-78 lưu thêm mã và nội dung các lệnh cạnh `view`. */
interface StoredSend {
  view?: unknown;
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
export const sendOf = (json: string | null): BoardPlan['send'] => PlanSendSchema.safeParse((parsed(json) as StoredSend | null)?.view).data ?? null;
