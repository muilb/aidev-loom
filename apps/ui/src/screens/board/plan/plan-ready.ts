// Vì sao kế hoạch chưa đưa đi được (F17 R40, AC-17-48; T-17-79), hàm thuần. Nút "Đưa … thẻ sang Sẵn sàng" (T-17-80) bật khi không còn mục nào
// ở đây; engine kiểm lại cùng luật nhờ `planItemState`.
import type { SprintPlan } from '@aidev/contracts';
import { invalidSprint } from '../sprint-model.ts';
import { toSprintDraft, type PlanRowData } from './plan-model.ts';

/** `empty`: chưa có thẻ. `sprint`: tên hoặc ngày chưa đúng. Ba loại sau đi với số thẻ: thiếu mục, vừa đổi, đã rời Backlog. */
export type PlanBlock = { kind: 'empty' | 'sprint' } | { kind: 'gaps' | 'changed' | 'gone'; count: number };

export function planBlocks(plan: SprintPlan, rows: readonly PlanRowData[]): PlanBlock[] {
  const cards = (kind: 'gaps' | 'changed' | 'gone', hit: (row: PlanRowData) => boolean): PlanBlock[] => {
    const count = rows.filter(hit).length;
    return count > 0 ? [{ kind, count }] : [];
  };
  return [
    ...(plan.items.length === 0 ? [{ kind: 'empty' } as const] : []),
    ...(invalidSprint(toSprintDraft(plan.sprint)).size > 0 ? [{ kind: 'sprint' } as const] : []),
    ...cards('gaps', ({ state }) => state.state !== 'gone' && state.gaps.length > 0),
    ...cards('changed', ({ state }) => state.state === 'changed'),
    ...cards('gone', ({ state }) => state.state === 'gone'),
  ];
}

/** Điều kiện bật nút đưa đi. */
export const canSendPlan = (plan: SprintPlan, rows: readonly PlanRowData[]): boolean => planBlocks(plan, rows).length === 0;
