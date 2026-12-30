// Đọc bảng dán, CSV và Markdown thành hàng và cột (F17 R47, R48, AC-17-59). Chữ nào không vào hàng thì nằm trong `skipped`, không mất im lặng.
import { type SkippedRow, TABLE_DELIMITERS, TABLE_LIMITS, type TableDelimiter, type TableEncoding, type TableFormat, type TableRead, type TableRow } from './table.ts';
import { columnUseOf } from './table-columns.ts';

/** Số byte nối tiếp sau byte đầu `b`, và khoảng hợp lệ của byte nối đầu tiên (bỏ cách viết dài thừa, nửa ký tự và số quá lớn); `null` = sai luật. */
function utf8Tail(b: number): readonly [length: number, low: number, high: number] | null {
  if (b < 0x80) return [0, 0, 0];
  if (b >= 0xc2 && b <= 0xdf) return [1, 0x80, 0xbf];
  if (b >= 0xe0 && b <= 0xef) return [2, b === 0xe0 ? 0xa0 : 0x80, b === 0xed ? 0x9f : 0xbf];
  if (b >= 0xf0 && b <= 0xf4) return [3, b === 0xf0 ? 0x90 : 0x80, b === 0xf4 ? 0x8f : 0xbf];
  return null;
}

function isUtf8(bytes: Uint8Array): boolean {
  for (let i = 0; i < bytes.length; ) {
    const tail = utf8Tail(bytes[i++] ?? 0);
    if (tail === null) return false;
    let [left, low, high] = tail;
    for (; left > 0; left--, [low, high] = [0x80, 0xbf]) {
      const next = bytes[i++] ?? 0;
      if (next < low || next > high) return false;
    }
  }
  return true;
}

/**
 * Bảng mã của file: đúng luật UTF-8 thì là UTF-8, còn lại coi là Shift-JIS. `utf-16`: kiểu "Unicode Text" của Excel, app không đọc; người dùng lưu
 * lại thành CSV UTF-8. `null`: có byte 0, không phải file chữ (ví dụ `.xlsx`).
 */
export function guessTableEncoding(bytes: Uint8Array): TableEncoding | 'utf-16' | null {
  const mark = ((bytes[0] ?? 0) << 8) | (bytes[1] ?? 0);
  if (mark === 0xfffe || mark === 0xfeff) return 'utf-16';
  if (bytes.includes(0)) return null;
  return isUtf8(bytes) ? 'utf-8' : 'shift_jis';
}

const filled = (cells: readonly string[]): number => cells.filter((c) => c.trim() !== '').length;
const linesOf = (text: string): string[] => text.split('\n');

/** Ô mở bằng dấu nháy kép. Không có dấu đóng đứng ngay trước dấu ngăn thì dấu nháy là chữ thường: Excel chép ô `"A" và B` ra nguyên như vậy. */
function quotedCell(text: string, from: number, delimiter: string): { value: string; end: number } | null {
  let end = from + 1;
  for (;;) {
    end = text.indexOf('"', end);
    if (end < 0) return null;
    if (text[end + 1] !== '"') break;
    end += 2;
  }
  const next = text[end + 1];
  if (next !== undefined && next !== delimiter && next !== '\n') return null;
  return { value: text.slice(from + 1, end).replaceAll('""', '"'), end: end + 1 };
}

function cellRows(text: string, delimiter: TableDelimiter): TableRow[] {
  const rows: TableRow[] = [];
  let cells: string[] = [];
  let i = 0;
  while (i <= text.length) {
    const quoted = text[i] === '"' ? quotedCell(text, i, delimiter) : null;
    let end = quoted?.end ?? i;
    while (end < text.length && text[end] !== delimiter && text[end] !== '\n') end++;
    cells.push(quoted?.value ?? text.slice(i, end));
    if (text[end] !== delimiter) {
      rows.push({ at: rows.length + 1, cells });
      cells = [];
    }
    i = end + 1;
  }
  return rows.filter((r) => filled(r.cells) > 0);
}

/** Dòng tên cột: hàng đầu tiên, trong mười hàng đầu, có tên cột tiêu đề hoặc có từ hai tên app biết. */
function headerIndex(rows: readonly TableRow[]): number {
  return rows.slice(0, 10).findIndex(({ cells }) => {
    const uses = cells.map(columnUseOf).filter((u) => u !== null);
    return uses.includes('title') || new Set(uses).size >= 2;
  });
}

const tooLarge = (format: TableFormat, limit: keyof typeof TABLE_LIMITS): TableRead => ({ format, headerAt: null, columns: [], rows: [], skipped: [], tooLarge: limit });

function tableOf(format: TableFormat, all: TableRow[], header: number, outside: SkippedRow[] = []): TableRead {
  // Ô trống ở cuối hàng không tính: Excel hay lưu cả các cột trống bên phải.
  const width = all.reduce((n, r) => Math.max(n, r.cells.findLastIndex((c) => c.trim() !== '') + 1), 0);
  if (width > TABLE_LIMITS.columns) return tooLarge(format, 'columns');
  const pad = (cells: string[]): string[] => Array.from({ length: width }, (_v, i) => cells[i] ?? '');
  const above = all.slice(0, Math.max(header, 0)).map((r): SkippedRow => ({ at: r.at, reason: 'above_header', text: rowText(r.cells) }));
  return {
    format, headerAt: all[header]?.at ?? null, columns: pad((all[header]?.cells ?? []).map((c) => c.replace(/\s+/g, ' ').trim())),
    rows: all.slice(header + 1).map((r) => ({ at: r.at, cells: pad(r.cells) })),
    skipped: [...above, ...outside].sort((a, b) => a.at - b.at),
  };
}

/** Chữ của một hàng để hiện cạnh lý do bị bỏ. */
export const rowText = (cells: readonly string[]): string => cells.map((c) => c.trim()).filter((c) => c !== '').join(' | ');

const SEPARATOR = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const BREAK = /<br\s*\/?>/gi;
const pipeCells = (line: string): string[] =>
  line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map((c) => c.replaceAll('\\|', '|').replace(BREAK, '\n').trim());
const isTableStart = (lines: readonly string[], i: number): boolean => {
  const [head, rule] = [lines[i] ?? '', lines[i + 1] ?? ''];
  return head.includes('|') && rule.includes('-') && SEPARATOR.test(rule) && pipeCells(head).length === pipeCells(rule).length;
};

/** Bảng đầu tiên, cộng các bảng sau có cùng tên cột (mỗi nhóm một bảng). Bảng khác tên cột và chữ quanh bảng thì ghi là bị bỏ. */
function markdownTable(text: string): TableRead {
  const lines = linesOf(text);
  const rows: TableRow[] = [];
  const outside: SkippedRow[] = [];
  for (let i = 0; i < lines.length; i++) {
    const head = isTableStart(lines, i) ? pipeCells(lines[i] ?? '') : null;
    if (head !== null && (rows.length === 0 || JSON.stringify(rows[0]?.cells) === JSON.stringify(head))) {
      if (rows.length === 0) rows.push({ at: i + 1, cells: head });
      const width = head.length;
      i += 2;
      for (; (lines[i] ?? '').includes('|'); i++) {
        const cells = pipeCells(lines[i] ?? '');
        // Dư ô thường do dấu `|` chưa được thoát: gộp vào ô cuối thay vì bỏ.
        if (filled(cells) > 0) rows.push({ at: i + 1, cells: [...cells.slice(0, width - 1), cells.slice(width - 1).join(' | ')] });
      }
      i--;
    } else if ((lines[i] ?? '').trim() !== '') outside.push({ at: i + 1, reason: 'outside', text: (lines[i] ?? '').trim() });
  }
  return tableOf({ kind: 'markdown_table' }, rows, rows.length === 0 ? -1 : 0, outside);
}

const ITEM = /^([ \t]*)(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[ \][ \t]+)?(\S.*)$/;
const indentOf = (line: string): number => (/^[ \t]*/.exec(line)?.[0] ?? '').replaceAll('\t', '    ').length;

/** Mục cấp một là thẻ, phần thụt vào bên dưới là yêu cầu (R47). Mục đã đánh dấu `[x]` giữ nguyên dấu để người dùng thấy. */
function markdownList(text: string): TableRead {
  const lines = linesOf(text);
  const base = indentOf(lines.find((l) => ITEM.test(l)) ?? '');
  const items: { at: number; title: string; body: string[] }[] = [];
  const outside: SkippedRow[] = [];
  let inside = false;
  lines.forEach((line, i) => {
    const last = items.at(-1);
    const [m, indent] = [ITEM.exec(line), indentOf(line)];
    if (m && indent <= base + 1) {
      items.push({ at: i + 1, title: m[2] ?? '', body: [] });
      inside = true;
    } else if (line.trim() === '') last?.body.push('');
    else if (inside && last && indent > base) last.body.push(line.replaceAll('\t', '    '));
    // Dòng viết tiếp ngay dưới tiêu đề mà không thụt vào vẫn thuộc mục đó.
    else if (inside && last?.body.length === 0 && !/^#{1,6}\s/.test(line)) last.title += ` ${line.trim()}`;
    else {
      inside = false;
      outside.push({ at: i + 1, reason: 'outside', text: line.trim() });
    }
  });
  const rows = items.map(({ at, title, body }) => {
    const cut = body.reduce((n, l) => (l === '' ? n : Math.min(n, indentOf(l))), Infinity);
    return { at, cells: [title, body.map((l) => l.slice(cut)).join('\n').trim()] };
  });
  return tableOf({ kind: 'markdown_list' }, rows, -1, outside);
}

/** Số hàng có cùng số cột với hàng đầu, khi hàng đầu có từ hai cột. */
function fit(rows: readonly TableRow[]): number {
  const width = rows[0]?.cells.length ?? 0;
  return width < 2 ? 0 : rows.filter((r) => r.cells.length === width).length;
}

function guessFormat(text: string): TableFormat {
  const lines = linesOf(text);
  if (lines.some((_line, i) => isTableStart(lines, i))) return { kind: 'markdown_table' };
  if (fit(cellRows(text, '\t')) > 0) return { kind: 'cells', delimiter: '\t' };
  // Quanh danh sách có thể có vài câu dẫn, nên so số mục với số dòng sát lề không phải mục.
  const atMargin = lines.filter((l) => /^\S/.test(l) && !/^#{1,6}\s/.test(l));
  const items = lines.filter((l) => ITEM.test(l)).length;
  if (items > 0 && items >= atMargin.filter((l) => !ITEM.test(l)).length) return { kind: 'markdown_list' };
  const [best] = TABLE_DELIMITERS.map((delimiter) => ({ delimiter, score: fit(cellRows(text, delimiter)) })).sort((a, b) => b.score - a.score);
  return { kind: 'cells', delimiter: best?.delimiter ?? '\t' };
}

export interface TableReadOptions {
  /** Người dùng chọn lại cách đọc. */
  format?: TableFormat | undefined;
  /** Người dùng chọn lại dòng tên cột theo `at`; `null` = bảng không có dòng tên cột. Chỉ dùng cho bảng dán và CSV. */
  headerAt?: number | null | undefined;
}

export function readTable(source: string, o: TableReadOptions = {}): TableRead {
  if (source.length > TABLE_LIMITS.chars) return tooLarge(o.format ?? { kind: 'cells', delimiter: '\t' }, 'chars');
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const format = o.format ?? guessFormat(text);
  if (format.kind === 'markdown_table') return markdownTable(text);
  if (format.kind === 'markdown_list') return markdownList(text);
  const rows = cellRows(text, format.delimiter);
  return tableOf(format, rows, o.headerAt === undefined ? headerIndex(rows) : rows.findIndex((r) => r.at === o.headerAt));
}
