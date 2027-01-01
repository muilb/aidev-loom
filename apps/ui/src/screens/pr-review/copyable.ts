import type { ReviewerView, ReviewFindingView } from '@aidev/contracts';

const SKIP: ReadonlySet<ReviewFindingView['state']> = new Set(['dismissed', 'merged_into']);

/** Nhận xét còn đáng chép, mỗi finding một lần dù nhiều reviewer cùng nêu. */
export function copyable(reviewers: readonly ReviewerView[]): ReviewFindingView[] {
  const byId = new Map(reviewers.flatMap((r) => r.findings).filter((f) => !SKIP.has(f.state)).map((f) => [f.id, f]));
  return [...byId.values()];
}
