// Viết và sửa chữ của một file trong kho. Sửa file đã có thì chỉ đụng dòng cần đổi, để PR không có chỗ đổi thừa.
import { MEMORY_ENTRY_LIMITS, type MemoryFrontmatter, type SourceRef, utf8Bytes } from '@aidev/contracts';
import { stringify } from 'yaml';

const HIDDEN = /\r(?!\n)|(?![\t\n\r])[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029]/u;
/** Cùng luật với dấu ký tự ẩn của màn xem trước (F17 R10b). */
export const hasHidden = (s: string): boolean => HIDDEN.test(s);

const KEYS = ['id', 'title', 'summary', 'type', 'paths', 'tags', 'related', 'status', 'supersedes', 'sources', 'created', 'updated'] as const;

/** Mục đủ frontmatter và thân. Khoá trống thì không ghi; giá trị nào YAML có thể hiểu thành kiểu khác thì tự có nháy. */
export function entryText(f: MemoryFrontmatter, body: string): string {
  const kept = KEYS.flatMap((k) => (f[k] === undefined || (Array.isArray(f[k]) && f[k].length === 0) ? [] : [[k, f[k]] as const]));
  return `---\n${stringify(Object.fromEntries(kept), { lineWidth: 0, aliasDuplicateObjects: false })}---\n${body}\n`;
}

/** Đổi `status` trong frontmatter, giữ nguyên mọi dòng khác. */
export function withStatus(text: string, status: MemoryFrontmatter['status']): string {
  const m = /^(\ufeff?---[ \t]*\r?\n)([\s\S]*?\r?\n)(---[ \t]*(?:\r?\n|$))/.exec(text);
  if (!m) return text;
  const [all, open = '', yaml = '', close = ''] = m;
  const eol = open.endsWith('\r\n') ? '\r\n' : '\n';
  const line = `status: ${status}`;
  const next = /^status[ \t]*:.*$/m.test(yaml) ? yaml.replace(/^status[ \t]*:[^\r\n]*/m, line) : `${yaml}${line}${eol}`;
  return `${open}${next}${close}${text.slice(all.length)}`;
}

/** Thêm một dòng danh sách vào cuối file. */
export function withLine(text: string, line: string): string {
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const head = text.trimEnd();
  const last = head.slice(head.lastIndexOf('\n') + 1);
  return `${head}${/^\s*[-*+] /.test(last) ? eol : eol + eol}${line}${eol}`;
}

/** Dấu mở chú thích ở bất kỳ đâu; dấu mở khối code hay khối HTML ở đầu dòng. Không đóng thì phần sau của file bị ẩn hoặc thành code khi xem. */
const OPENERS = /<!--|^[ \t]*(?:`{3,}|~{3,}|<(?=[a-z/?!]))/gim;
/** Thêm `\` để các dấu đó chỉ là chữ thường. */
export const plainBlocks = (text: string): string => text.replace(OPENERS, (m) => m.replace(/[`~<]/g, '\\$&'));

export const mocLine = (id: string, summary: string): string => `- [[${id}]] — ${plainBlocks(summary.replace(/\[\[|\]\]/g, ''))}`;
export const bodyBytes = (body: string): number => utf8Bytes(body.trim());

/** Gộp xong mà quá trần của R15: phần giữ, và số giá trị phải bỏ để báo cho người chốt. */
interface Merged<T> { kept: T[]; cut: number }
/** Nguồn không trùng; quá trần thì giữ nguồn mới nhất. */
export function mergeSources(...lists: readonly (readonly SourceRef[])[]): Merged<SourceRef> {
  const all = [...new Map(lists.flat().map((s) => [JSON.stringify(s), s])).values()];
  return { kept: all.slice(-50), cut: Math.max(0, all.length - 50) };
}
export function mergeTexts(max: number, ...lists: readonly (readonly string[])[]): Merged<string> {
  const all = [...new Set(lists.flat())];
  return { kept: all.slice(0, max), cut: Math.max(0, all.length - max) };
}
export const mergePaths = (...lists: readonly (readonly string[])[]): Merged<string> => mergeTexts(MEMORY_ENTRY_LIMITS.paths, ...lists);
