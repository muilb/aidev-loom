// Kế hoạch dạng Markdown để dán cho nhóm bàn (F17 R37; T-17-79), hàm thuần. Tiêu đề thẻ, tên người, tên sprint do người khác viết: mọi chữ
// đó phải ra đúng là chữ, không thành định dạng, link hay nhắc tên ở nơi dán.
import { visibleName } from '../../sessions/common/visibleText.ts';

/** `-`, `+`, `1.` ở đầu dòng mở danh sách. */
const LIST_MARK = /^(\d*)([-+.)])(?=\s|$)/;
const SPECIAL = /[\\`*_[\]<>#~|&$]/g;
/** GitHub tự biến địa chỉ, `@tên`, `#số` thành link cả khi có dấu `\` đứng trước; chỉ khung code chặn được. */
const LINKABLE = /:\/\/|www\.|@|#\d|gh-\d/i;

/** Khung code dài hơn mọi dãy dấu ` bên trong. */
function codeSpan(text: string): string {
  const fence = '`'.repeat(Math.max(0, ...[...text.matchAll(/`+/g)].map((m) => m[0].length)) + 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

/** Một dòng chữ thường. Ký tự vô hình hiện ra như trên màn. */
export function plainMarkdown(text: string): string {
  const line = visibleName(text.replace(/\s+/g, ' ').trim());
  return line.split(' ').map((word) => (LINKABLE.test(word) ? codeSpan(word) : word.replace(SPECIAL, '\\$&'))).join(' ').replace(LIST_MARK, '$1\\$2');
}

export interface PlanMarkdown {
  title: string;
  /** Các dòng dưới tiêu đề: nhãn của app và chữ người dùng nhập. */
  facts: readonly { label: string; text: string }[];
  cards: readonly { code: string; title: string; notes: readonly string[] }[];
}
export function planMarkdown({ title, facts, cards }: PlanMarkdown): string {
  const head = [`# ${plainMarkdown(title)}`, facts.map((f) => `- ${plainMarkdown(f.label)}: ${plainMarkdown(f.text)}`).join('\n')];
  const list = cards.map((c, i) => `${i + 1}. ${plainMarkdown(c.code)} ${plainMarkdown(c.title)}${c.notes.map((n) => `\n   - ${plainMarkdown(n)}`).join('')}`);
  return `${[...head, list.join('\n')].filter((part) => part !== '').join('\n\n')}\n`;
}
