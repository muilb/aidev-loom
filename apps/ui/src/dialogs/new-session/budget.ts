// Budget của session trong Xem trước (F02 R6b, T-02-10): ô token / phút, mặc định = budget của workflow, chỉ được
// thấp hơn hoặc bằng trần app đang đặt trong Settings (`budgetCap` của `workflow.preview`, F12 R9, 02 §14.2).
import type { BudgetInput, WorkflowPreview } from '@aidev/contracts';
import { useDraftState, type Draft } from './draft.ts';

/** Trường budget đặt được trong hộp thoại (lượt giữ theo workflow, spec chỉ nêu token và thời gian). */
export const BUDGET_FIELDS = ['tokens', 'minutes'] as const;
export type BudgetField = (typeof BUDGET_FIELDS)[number];
/** Giá trị thô người dùng gõ; trường vắng = chưa sửa = mặc định của workflow. */
export type BudgetDraft = Partial<Record<BudgetField, string>>;
export type BudgetError = 'invalid' | 'over';

export interface BudgetCheck {
  /** Phần gửi trong `session.create`; `undefined` khi mọi trường giữ mặc định. */
  value: BudgetInput | undefined;
  /** `turns` không có ô nhập: chỉ `over` khi workflow khai vượt trần. */
  errors: Partial<Record<BudgetField | 'turns', BudgetError>>;
}

/** Chữ hiện trong ô: bản nháp nếu đã sửa, không thì mặc định (phút `null` = không giới hạn → ô trống). */
export function budgetText(draft: BudgetDraft, budget: WorkflowPreview['budget'], f: BudgetField): string {
  const d = draft[f];
  if (d !== undefined) return d;
  const v = budget[f];
  return v === null ? '' : String(v);
}

/**
 * Kiểm bản nháp: số nguyên dương, không vượt trần. Ô phút để trống khi workflow không giới hạn phút → giữ mặc định;
 * xoá trống một ô có mặc định → lỗi `invalid` (budget không được bỏ trống). Trường chưa sửa cũng so với trần: workflow
 * khai cao hơn trần đang đặt trong Settings thì `session.create` từ chối (AC-12-07), nên báo ngay khi mở.
 */
export function checkBudget(draft: BudgetDraft, preview: Pick<WorkflowPreview, 'budget' | 'budgetCap'>): BudgetCheck {
  const value: BudgetInput = {};
  const errors: BudgetCheck['errors'] = {};
  if (preview.budget.turns > preview.budgetCap.turns) errors.turns = 'over';
  for (const f of BUDGET_FIELDS) {
    const raw = draft[f]?.trim();
    const def = preview.budget[f];
    const cap = preview.budgetCap[f];
    if (raw === undefined) {
      if (cap !== null && def !== null && def > cap) errors[f] = 'over';
      continue;
    }
    if (raw === '' && def === null) continue;
    if (!/^\d+$/.test(raw) || Number(raw) <= 0 || !Number.isSafeInteger(Number(raw))) {
      errors[f] = 'invalid';
      continue;
    }
    const n = Number(raw);
    if (cap !== null && n > cap) errors[f] = 'over';
    else if (n !== def) value[f] = n;
  }
  return { value: Object.keys(value).length > 0 ? value : undefined, errors };
}

/** Bản nháp theo từng workflow (đổi workflow rồi quay lại vẫn giữ những gì đã nhập, như form tham số). */
export function useBudgetDraft(workflowId: string | undefined, draft: Draft) {
  const [byWorkflow, setByWorkflow] = useDraftState<Record<string, BudgetDraft>>(draft, 'budget', {});
  return {
    draft: workflowId === undefined ? {} : (byWorkflow[workflowId] ?? {}),
    set(f: BudgetField, v: string) {
      if (workflowId !== undefined) setByWorkflow((s) => ({ ...s, [workflowId]: { ...s[workflowId], [f]: v } }));
    },
  };
}
