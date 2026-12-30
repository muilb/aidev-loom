// Các lần chạy check ở tab Kiểm tra (F03 R6).
import type { CheckRunView, Id } from '@aidev/contracts';

/** Lần chạy mới nhất của mỗi bước; `runs` xếp mới nhất trước. Các lần còn lại là lần cũ, hiện thu gọn (R6). */
export function latestRuns(runs: readonly CheckRunView[]): ReadonlySet<Id> {
  const byStep = new Map<string, Id>();
  for (const r of runs) if (!byStep.has(r.stepId)) byStep.set(r.stepId, r.stepRunId);
  return new Set(byStep.values());
}
