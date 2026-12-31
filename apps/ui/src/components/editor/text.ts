// Phần thuần của ô soạn: kiểu xuống dòng và chỗ của lỗi. Không đụng DOM.
import type { Text } from '@codemirror/state';

/** Lỗi hay cảnh báo của bản đang soạn, cùng dạng với `issues` của `workflow.validate`. Dòng và cột từ 1, cột theo UTF-16. */
export interface EditorIssue {
  severity: 'error' | 'warning';
  line: number;
  column?: number | undefined;
  /** Ngay sau ký tự cuối. */
  end?: { line: number; column: number } | undefined;
  message: string;
  suggestion?: string | undefined;
  /** Lỗi nói về file này, chữ ở dòng `line` chỉ trỏ tới nó. */
  file?: string | undefined;
}

export type Eol = '\n' | '\r\n';

/** Kiểu xuống dòng của file: kiểu gặp nhiều hơn. Editor chỉ giữ `\n`, nên phải nhớ để trả lại đúng (F05 §12.5). */
export function eolOf(text: string): Eol {
  const crlf = text.split('\r\n').length - 1;
  return crlf > text.split('\n').length - 1 - crlf ? '\r\n' : '\n';
}

export const toLf = (text: string): string => text.replace(/\r\n?/g, '\n');
export const withEol = (text: string, eol: Eol): string => (eol === '\n' ? text : text.replaceAll('\n', eol));

/** Vị trí trong `doc`; dòng hay cột quá cuối thì lấy chỗ cuối gần nhất, vì chữ có thể đã đổi từ lúc kiểm. */
function offset(doc: Text, line: number, column: number): number {
  const l = doc.line(Math.min(Math.max(line, 1), doc.lines));
  return Math.min(l.from + Math.max(column, 1) - 1, l.to);
}

/** Đoạn phải gạch chân. Không có chỗ kết thúc, hay đoạn rỗng → từ chỗ bắt đầu tới hết chữ của dòng; vẫn rỗng → cả phần chữ của dòng. */
export function issueRange(doc: Text, i: EditorIssue): { from: number; to: number } {
  const line = doc.line(Math.min(Math.max(i.line, 1), doc.lines));
  const from = i.column === undefined ? line.from + (/^\s*/.exec(line.text)?.[0].length ?? 0) : offset(doc, i.line, i.column);
  if (i.end !== undefined) {
    const to = offset(doc, i.end.line, i.end.column);
    if (to > from) return { from, to };
  }
  const to = line.from + line.text.trimEnd().length;
  if (to > from) return { from, to };
  return { from: line.from + (line.text.length - line.text.trimStart().length), to: Math.max(to, line.from) };
}
