// Thẻ nháp dạng Markdown để dán ra ngoài khi chưa tạo được trên trạm (F17 R44, AC-17-57; T-17-88), hàm thuần. Chữ do agent viết phải ra đúng là
// chữ: tiêu đề và điều kiện xong được thoát ký tự, yêu cầu nằm trong khung code để giữ nguyên xuống dòng.
import type { CardDraft } from '@aidev/contracts';
import { visibleCommand } from '../../sessions/common/visibleText.ts';
import { plainMarkdown } from '../plan/plan-markdown.ts';

export interface DraftLabels {
  title: string;
  request: string;
  criteria: string;
  /** "Cỡ S · Workflow implement". */
  facts(draft: CardDraft): string;
}

/** Khung code dài hơn mọi dãy dấu ` bên trong, lùi vào trong mục của thẻ. */
function codeBlock(text: string): string {
  const fence = '`'.repeat(Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length)) + 1);
  return [`${fence}text`, ...text.split(/\r\n|\r|\n/).map(visibleCommand), fence].map((l) => (l === '' ? '' : `   ${l}`)).join('\n');
}

export function draftsMarkdown(drafts: readonly CardDraft[], label: DraftLabels): string {
  const cards = drafts.map((d, i) => {
    const pad = ' '.repeat(`${i + 1}. `.length - 3);
    const body = [
      `   ${plainMarkdown(label.facts(d))}`,
      ...(d.request.trim() === '' ? [] : [`   ${plainMarkdown(label.request)}:\n\n${codeBlock(d.request.trim())}`]),
      ...(d.criteria.length === 0 ? [] : [`   ${plainMarkdown(label.criteria)}:\n\n${d.criteria.map((c) => `   - ${plainMarkdown(c)}`).join('\n')}`]),
    ].join('\n\n');
    return `${i + 1}. ${plainMarkdown(d.title)}\n\n${pad === '' ? body : body.replace(/^(?=.)/gm, pad)}`;
  });
  return `${[`# ${plainMarkdown(label.title)}`, ...cards].join('\n\n')}\n`;
}
