// Chữ của nút "Sao chép Markdown" (F10 R20, AC-10-55; T-10-61). Mức ghi như bản đăng lên PR (R22); `@tên` xử lý như R21 để dán lên GitHub
// không nhắc ai. Ký tự ẩn hiện thành mã, đúng như trên màn hình.
import { prReviewText, type ReviewerView, type ReviewFindingView } from '@aidev/contracts';
import { visibleCode, visibleName } from '../../components/visibleText.ts';

/** Đoạn mã một dòng; tên file có dấu ` thì dùng hàng rào dài hơn. */
function codeSpan(text: string): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(longest + 1);
  return longest === 0 ? `\`${text}\`` : `${fence} ${text} ${fence}`;
}

const SKIP: ReadonlySet<ReviewFindingView['state']> = new Set(['dismissed', 'merged_into']);

/** Nhận xét còn đáng chép, mỗi finding một lần dù nhiều reviewer cùng nêu. */
export function copyable(reviewers: readonly ReviewerView[]): ReviewFindingView[] {
  const byId = new Map(reviewers.flatMap((r) => r.findings).filter((f) => !SKIP.has(f.state)).map((f) => [f.id, f]));
  return [...byId.values()];
}

export function reviewMarkdown({ title, findings, unseen }: { title: string; findings: readonly ReviewFindingView[]; unseen: string | null }): string {
  const items = findings.map(({ severity, file, line, message }) => {
    const where = file === null ? '' : `${codeSpan(visibleName(line === null ? file : `${file}:${line}`))} `;
    // Dòng sau của lời nhận xét thụt vào để vẫn thuộc đúng gạch đầu dòng.
    return `- ${where}**${severity}**: ${prReviewText(visibleCode(message)).replace(/\r?\n(?=[^\r\n])/g, '\n  ')}`;
  });
  return [title, ...(unseen === null ? [] : [unseen]), items.join('\n')].join('\n\n');
}
