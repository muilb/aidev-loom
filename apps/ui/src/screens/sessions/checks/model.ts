// Các lần chạy ở tab Kiểm tra (F03 R6, F07 §5).
import { FINDING_SEVERITIES, type CheckRunView, type FindingSeverity, type Id, type ReviewFindingView, type ReviewRunView } from '@aidev/contracts';

export type AnyRun = CheckRunView | (ReviewRunView & { uses: 'review' });

/** Lần chạy mới nhất của mỗi bước; `runs` xếp mới nhất trước. Các lần còn lại là lần cũ, hiện thu gọn (R6). */
export function latestRuns(runs: readonly Pick<AnyRun, 'stepId' | 'stepRunId'>[]): ReadonlySet<Id> {
  const byStep = new Map<string, Id>();
  for (const r of runs) if (!byStep.has(r.stepId)) byStep.set(r.stepId, r.stepRunId);
  return new Set(byStep.values());
}

interface Loaded<T> {
  items: readonly T[];
  /** Còn trang cũ hơn chưa tải. */
  more: boolean;
}

/**
 * Trộn hai danh sách, mới nhất trước (id của step run tăng theo thời gian). Danh sách còn trang chưa tải thì chỉ biết tới lần chạy cũ
 * nhất đã tải: lần chạy cũ hơn mốc đó của danh sách kia chờ tới khi tải thêm, để sau này không có dòng nào chen vào giữa.
 */
export function mergeRuns(checks: Loaded<CheckRunView>, reviews: Loaded<ReviewRunView>): AnyRun[] {
  const floor = [checks, reviews].reduce((max, l) => {
    const last = l.more ? (l.items.at(-1)?.stepRunId ?? '') : '';
    return last > max ? last : max;
  }, '');
  const all: AnyRun[] = [...checks.items, ...reviews.items.map((r) => ({ ...r, uses: 'review' as const }))];
  return all.filter((r) => r.stepRunId >= floor).sort((a, b) => (a.stepRunId < b.stepRunId ? 1 : -1));
}

/** Mức có trong danh sách finding, nặng trước. */
export const severitiesOf = (findings: readonly Pick<ReviewFindingView, 'severity'>[]): FindingSeverity[] => FINDING_SEVERITIES.filter((s) => findings.some((f) => f.severity === s));

/** Finding không gắn file (nhãn "Yêu cầu", F07 §5) đứng đầu bảng; còn lại giữ thứ tự engine trả (nặng trước). */
export const requirementFirst = (findings: readonly ReviewFindingView[]): ReviewFindingView[] => [...findings.filter((f) => f.file === null), ...findings.filter((f) => f.file !== null)];
