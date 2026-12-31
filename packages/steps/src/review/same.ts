// Điểm Jev `review.same_finding` (F07 R5, T-07-18): hai finding gần nhau mà lời khác nhau có phải là một lỗi không. Dùng phần còn lại của trần
// `REVIEW_ASKS` trong vòng. Mọi trường hợp không chắc → giữ riêng.
import { type Finding, FINDING_SEVERITIES, type Question, type ReviewMerge } from '@aidev/contracts';
import type { StepContext } from '@aidev/kernel';
import { askYes } from './resolved.ts';

/** Đúng câu đã đo ở spike S10: ngưỡng 0,85 của ADR-010 chỉ có nghĩa với câu này. */
const SAME_QUESTION: Question = {
  type: 'noul',
  instructions: 'Do these two review findings describe the same underlying problem?',
  criteria: {
    true: 'Both findings point at the same defect, even if wording, severity or suggested fix differ',
    false: 'The findings are about different problems, even if they are in the same file or nearby lines',
  },
};

/** Cặp chưa chắc mà Jev được phép quyết và thấy là một; cặp có finding nặng hỏi trước, tối đa `left` câu. `providerOf`: provider của một reviewer. */
export async function samePairs(
  ctx: Pick<StepContext<unknown>, 'decide' | 'signal'>, merged: Pick<ReviewMerge, 'findings' | 'unsure'>, left: number, providerOf: (reporter: string | undefined) => string | undefined,
): Promise<ReviewMerge['unsure']> {
  const text = ({ reporter, file, line, severity, message }: Finding): string => JSON.stringify({ reviewer: providerOf(reporter), file, line, severity, message }, null, 2);
  const rank = (f: Finding): number => FINDING_SEVERITIES.indexOf(f.severity);
  const pairs = merged.unsure.flatMap((at) => {
    const [a, b] = [merged.findings[at[0]], merged.findings[at[1]]];
    return a && b ? [{ at, worst: Math.min(rank(a), rank(b)), texts: [text(a), text(b)] as const }] : [];
  }).sort((x, y) => x.worst - y.worst).slice(0, Math.max(0, left));
  const { yes } = await askYes(ctx, pairs.map(({ texts }) => ({
    point: 'review.same_finding', question: SAME_QUESTION, pair: texts,
    state: [{ title: 'Finding A', text: texts[0], untrusted: true }, { title: 'Finding B', text: texts[1], untrusted: true }],
  })));
  return pairs.filter((_, i) => yes[i]).map((p) => p.at);
}
