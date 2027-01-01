// Chữ của nút "Sao chép Markdown" (F10 R20, AC-10-55; T-10-61). Mức ghi như bản đăng lên PR (R22); `@tên` xử lý như R21 để dán lên GitHub
// không nhắc ai. Ký tự ẩn hiện thành mã, đúng như trên màn hình. Nạp khi bấm nút.
import { codeSpan, prReviewText, type ReviewFindingView, shortenLocalPaths } from '@aidev/contracts';
import { visibleCode, visibleName } from '../../components/visibleText.ts';

export function reviewMarkdown({ title, findings, unseen }: { title: string; findings: readonly ReviewFindingView[]; unseen: string | null }): string {
  const items = findings.map(({ severity, file, line, message }) => {
    const where = file === null ? '' : `${codeSpan(shortenLocalPaths(visibleName(line === null ? file : `${file}:${line}`)))} `;
    // Dòng sau của lời nhận xét thụt vào để vẫn thuộc đúng gạch đầu dòng.
    return `- ${where}**${severity}**: ${prReviewText(visibleCode(message)).replace(/\r?\n(?=[^\r\n])/g, '\n  ')}`;
  });
  return [title, ...(unseen === null ? [] : [unseen]), items.join('\n')].join('\n\n');
}
