// Ký hiệu kết quả check ở tab Kiểm tra (F03 R6, F08 §5: ✓ / ✗ / ⟳ cache); tên trạng thái đi kèm cho trình đọc màn
// hình (NFR-09: ký hiệu + chữ, màu chỉ bổ trợ).
import type { CHECK_RESULT_STATUSES, CheckResultView, CheckRunView, Id } from '@aidev/contracts';
import { visibleName } from '../common/visibleText.ts';

type CheckStatus = (typeof CHECK_RESULT_STATUSES)[number];

export const CHECK_SYMBOL: Record<CheckStatus, string> = { passed: '✓', failed: '✕', env_error: '⚠', cancelled: '⊘' };

/** Pass dùng lại kết quả cũ (F08 R5) hiện `⟳` thay cho `✓`. */
export function checkSymbol(r: Pick<CheckResultView, 'status' | 'cached'>): string {
  return r.cached && r.status === 'passed' ? '⟳' : CHECK_SYMBOL[r.status];
}

/** Lần chạy mới nhất của mỗi bước; `runs` xếp mới nhất trước. Các lần còn lại là lần cũ, hiện thu gọn (R6). */
export function latestRuns(runs: readonly CheckRunView[]): ReadonlySet<Id> {
  const byStep = new Map<string, Id>();
  for (const r of runs) if (!byStep.has(r.stepId)) byStep.set(r.stepId, r.stepRunId);
  return new Set(byStep.values());
}

/** `file:line` của finding; thiếu dòng → chỉ file; không file → null. */
export function findingLocation(f: { file: string | null; line: number | null }): string | null {
  if (f.file === null) return null;
  const file = visibleName(f.file);
  return f.line === null ? file : `${file}:${f.line}`;
}
