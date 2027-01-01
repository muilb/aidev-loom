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

export const mocLine = (id: string, summary: string): string => `- [[${id}]] — ${summary.replace(/\[\[|\]\]/g, '')}`;
export const bodyBytes = (body: string): number => utf8Bytes(body.trim());

/** Nguồn không trùng; quá trần của R15 thì giữ nguồn mới nhất. */
export const mergeSources = (...lists: readonly (readonly SourceRef[])[]): SourceRef[] => [...new Map(lists.flat().map((s) => [JSON.stringify(s), s])).values()].slice(-50);
export const mergePaths = (...lists: readonly (readonly string[])[]): string[] => [...new Set(lists.flat())].slice(0, MEMORY_ENTRY_LIMITS.paths);
