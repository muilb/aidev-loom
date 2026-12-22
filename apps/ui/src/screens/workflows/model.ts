// Nhóm danh sách workflow theo nguồn cho màn Workflows (F05 R1; T-05-04). Hàm thuần, dùng chung màn, engine giả và test.
import type { WorkflowSource, WorkflowSummary } from '@aidev/contracts';

/** Thứ tự nạp (02 §3.9): nguồn sau che nguồn trước khi trùng `id`. */
export const SOURCE_ORDER: readonly WorkflowSource[] = ['built-in', 'user', 'project'];

export interface WorkflowGroup {
  source: WorkflowSource;
  items: WorkflowSummary[];
}

/** Nhóm theo nguồn, theo thứ tự nạp; trong nhóm giữ thứ tự engine trả. Nhóm rỗng bị bỏ. */
export function groupBySource(items: readonly WorkflowSummary[]): WorkflowGroup[] {
  return SOURCE_ORDER.map((source) => ({ source, items: items.filter((w) => w.source === source) })).filter((g) => g.items.length > 0);
}

/**
 * Dòng kia của cặp trùng `id` (AC-05-08): dòng bị che → nguồn đang được dùng thay; dòng có hiệu lực → nguồn bị nó che.
 * `null` khi không tìm thấy (engine chỉ trả dòng có hiệu lực).
 */
export function counterpart(item: WorkflowSummary, all: readonly WorkflowSummary[]): WorkflowSource | null {
  if (!item.overridden) return null;
  const others = all.filter((w) => w.id === item.id && w.source !== item.source && w.effective !== item.effective);
  if (item.effective) return others.at(-1)?.source ?? null;
  return others.find((w) => w.effective)?.source ?? null;
}

export const workflowKey = (w: { source: WorkflowSource; id: string }) => `${w.source}:${w.id}`;
