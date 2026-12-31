// Bước ghép cột khi đổi bảng dán, CSV, Markdown thành thẻ nháp (F17 R47, R48; T-17-93), hàm thuần. Phần đọc và đổi thẻ nằm ở
// `contracts/src/board/table*.ts`; ở đây chỉ có lựa chọn của người dùng.
import {
  guessColumns, guessTableEncoding, readTable, tableCards, TABLE_DELIMITERS, TABLE_LIMITS,
  type ColumnUse, type SkippedRow, type TableCards, type TableEncoding, type TableFormat, type TableRead, type TableRow,
} from '@aidev/contracts';

/** Chữ đã dán, hoặc byte của file; file chỉ nằm trong bộ nhớ của màn (R47). */
export type TableSource = { kind: 'paste'; text: string } | { kind: 'file'; name: string; bytes: Uint8Array };
/** Người dùng chọn lại; thiếu = theo app đoán. */
export interface TableChoices {
  encoding?: TableEncoding;
  format?: TableFormat;
  headerAt?: number | null;
  /** Theo số thứ tự cột, từ 0. */
  uses: Readonly<Record<number, ColumnUse>>;
  /** `at` của hàng tiêu đề nhóm vẫn muốn lấy. */
  keep: readonly number[];
  /** Tên lạ là ai; `null` = để trống người phụ trách. */
  people: ReadonlyMap<string, string | null>;
}
export const NO_CHOICES: TableChoices = { uses: {}, keep: [], people: new Map() };

/** Vì sao file không đọc được: kiểu "Unicode Text" của Excel, không phải file chữ, hoặc quá lớn. */
export type FileProblem = 'utf16' | 'not_text' | 'too_big';
/** Một ký tự UTF-8 dài nhất bốn byte, nên file lớn hơn mức này chắc chắn quá trần: không cần đọc vào bộ nhớ. */
export const MAX_FILE_BYTES = TABLE_LIMITS.chars * 4;

export type Decoded = { text: string; encoding: TableEncoding | null; damaged: boolean } | { problem: FileProblem };
export function decodeSource(source: TableSource, chosen: TableEncoding | undefined): Decoded {
  if (source.kind === 'paste') return { text: source.text, encoding: null, damaged: false };
  if (source.bytes.length > MAX_FILE_BYTES) return { problem: 'too_big' };
  const guess = guessTableEncoding(source.bytes);
  if (guess === 'utf-16') return { problem: 'utf16' };
  if (guess === null) return { problem: 'not_text' };
  const encoding = chosen ?? guess;
  const text = new TextDecoder(encoding).decode(source.bytes);
  return { text, encoding, damaged: text.includes('\ufffd') };
}

export const FORMATS: readonly TableFormat[] = [...TABLE_DELIMITERS.map((delimiter) => ({ kind: 'cells' as const, delimiter })), { kind: 'markdown_table' }, { kind: 'markdown_list' }];
const DELIMITER_NAME = { '\t': 'tab', ',': 'comma', ';': 'semicolon' } as const;
export const formatKey = (f: TableFormat) => (f.kind === 'cells' ? DELIMITER_NAME[f.delimiter] : f.kind);
export const formatOf = (key: string): TableFormat | undefined => FORMATS.find((f) => formatKey(f) === key);

/** Các hàng đầu để chọn dòng tên cột; chỉ bảng dán và CSV mới chọn được. */
export const headerRows = (text: string, format: TableFormat): TableRow[] => (format.kind === 'cells' ? readTable(text, { format, headerAt: null }).rows.slice(0, 10) : []);
export const readChosen = (text: string, { format, headerAt }: Pick<TableChoices, 'format' | 'headerAt'>): TableRead => readTable(text, { format, headerAt });

export function chosenUses(table: TableRead, { uses }: Pick<TableChoices, 'uses'>): ColumnUse[] {
  return guessColumns(table).map((guess, i) => (i in uses ? (uses[i] ?? null) : guess));
}

/** Đổi cách đọc thì cột và hàng khác hẳn, nên bỏ phần đã ghép; câu trả lời về tên người vẫn dùng được. */
export const readAgain = (c: TableChoices, next: Partial<Pick<TableChoices, 'encoding' | 'format' | 'headerAt'>>): TableChoices => {
  const { headerAt: _old, ...rest } = c;
  return { ...rest, uses: {}, keep: [], ...next };
};

/** Mỗi ô của thẻ chỉ lấy từ một cột: cột đang giữ ô đó thành chưa dùng tới. Riêng "Thêm vào yêu cầu" thì nhiều cột cùng dùng được. */
export function assignColumn(c: TableChoices, now: readonly ColumnUse[], column: number, use: ColumnUse): TableChoices {
  const next = now.map((u, i) => (i === column ? use : u === use && use !== 'append' ? null : u));
  return { ...c, uses: { ...next } };
}
export const keepRow = (c: TableChoices, at: number, on: boolean): TableChoices => ({ ...c, keep: on ? [...c.keep, at] : c.keep.filter((k) => k !== at) });
export const answerName = (c: TableChoices, name: string, memberId: string | null | undefined): TableChoices => {
  const people = new Map(c.people);
  if (memberId === undefined) people.delete(name);
  else people.set(name, memberId);
  return { ...c, people };
};

export interface Matched extends TableCards {
  uses: ColumnUse[];
  /** Tên lạ trong bảng, cả tên đã trả lời, để người dùng đổi lại được. */
  names: { name: string; count: number }[];
  /** Hàng bị bỏ, và hàng tiêu đề nhóm người dùng đã chọn lấy. */
  aside: (SkippedRow & { kept: boolean; canKeep: boolean })[];
}
export function matchTable(table: TableRead, c: TableChoices, members: readonly { id: string; name: string }[]): Matched {
  const uses = chosenUses(table, c);
  const keep = new Set(c.keep);
  // Đọc như chưa trả lời tên nào, chưa lấy lại hàng nào: danh sách câu hỏi và hàng bị bỏ đứng yên khi người dùng trả lời.
  const { skipped } = tableCards(table, { uses, members });
  const { unknownNames: names } = tableCards(table, { uses, members, keep });
  const title = uses.indexOf('title');
  const titled = new Set(table.rows.filter((r) => (r.cells[title] ?? '').trim() !== '').map((r) => r.at));
  return {
    ...tableCards(table, { uses, members, people: c.people, keep }),
    uses, names,
    aside: skipped.map((s) => ({ ...s, canKeep: s.reason === 'group' && titled.has(s.at), kept: s.reason === 'group' && titled.has(s.at) && keep.has(s.at) })),
  };
}

/** Vì sao chưa sang bước xem thẻ được; `null` = sang được. */
export type MatchBlock = 'chars' | 'columns' | 'no_title' | 'too_many' | 'empty' | 'names';
export function matchBlock(table: TableRead, m: Matched): MatchBlock | null {
  if (table.tooLarge) return table.tooLarge;
  if (table.rows.length === 0) return 'empty';
  if (!m.uses.includes('title')) return 'no_title';
  if (m.tooMany !== undefined) return 'too_many';
  if (m.cards.length === 0) return 'empty';
  return m.unknownNames.length > 0 ? 'names' : null;
}

/**
 * Chữ để băm thành mã nguồn (plan §12.2): cùng chữ, cùng cách đọc và cùng các hàng thì cùng mã. Vị trí thẻ tính theo danh sách, nên danh sách
 * khác hàng phải là nguồn khác; nếu không "Đã tạo" sẽ gắn nhầm thẻ. Ghép lại cột thì các hàng còn nguyên nên mã không đổi.
 */
export const sourceText = (text: string, table: TableRead, m: Pick<Matched, 'cards'>): string =>
  JSON.stringify(['aidev-table', 1, formatKey(table.format), m.cards.map((c) => c.at), text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').trimEnd()]);
export async function sha256(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
