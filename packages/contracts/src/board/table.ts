// Đổi bảng dán, CSV và Markdown thành thẻ nháp (F17 R47, R48; plan §12.1): hình dạng chung. Hàm thuần, không đọc file: nơi gọi đưa byte hoặc
// chữ vào. `table-read.ts` đọc thành hàng và cột, `table-columns.ts` đoán cột, `table-cards.ts` đổi hàng thành thẻ.

export const TABLE_ENCODINGS = ['utf-8', 'shift_jis'] as const;
export type TableEncoding = (typeof TABLE_ENCODINGS)[number];
/** Dấu ngăn cột: tab là ô chép từ Excel. */
export const TABLE_DELIMITERS = ['\t', ',', ';'] as const;
export type TableDelimiter = (typeof TABLE_DELIMITERS)[number];
/** Trần để màn hình không treo; quá trần thì không đọc tiếp và nói rõ. `chars`: số ký tự của cả bảng, `columns`: số cột có chữ. */
export const TABLE_LIMITS = { chars: 2_000_000, columns: 200 } as const;
/** Cách đọc; người dùng chọn lại được khi app đoán sai (R47). */
export type TableFormat = { kind: 'cells'; delimiter: TableDelimiter } | { kind: 'markdown_table' } | { kind: 'markdown_list' };

/**
 * `at`: số thứ tự từ 1. Bảng dán và CSV đếm theo hàng của bảng (một hàng có thể gồm nhiều dòng chữ), Markdown đếm theo dòng chữ. `cells` luôn đủ
 * số cột của bảng.
 */
export interface TableRow { at: number; cells: string[] }

/**
 * Hàng không thành thẻ. `above_header`: nằm trên dòng tên cột. `group`: chỉ có một ô có chữ trong khi các hàng khác có nhiều, thường là tiêu đề nhóm.
 * `no_title`: ô tiêu đề trống. `outside`: chữ nằm ngoài bảng hay danh sách Markdown. Hàng trống hẳn thì không ghi, vì không mất gì.
 */
export type SkipReason = 'above_header' | 'group' | 'no_title' | 'outside';
export interface SkippedRow { at: number; reason: SkipReason; text: string }

export interface TableRead {
  format: TableFormat;
  /** `at` của dòng tên cột; `null` = không tìm thấy, mọi hàng đều là dữ liệu. */
  headerAt: number | null;
  /** Tên từng cột đúng như trong bảng; chuỗi rỗng = không có tên. */
  columns: string[];
  rows: TableRow[];
  skipped: SkippedRow[];
  /** Vượt trần nào của `TABLE_LIMITS`; khi đó không có hàng, cột nào. */
  tooLarge?: keyof typeof TABLE_LIMITS;
}

/**
 * Cột vào ô nào. `append`: "Thêm vào yêu cầu", ghi kèm tên cột, nhiều cột cùng dùng được; các ô còn lại mỗi ô một cột. `null` = chưa dùng.
 */
export type ColumnUse = 'title' | 'request' | 'criteria' | 'size' | 'assignee' | 'workflow' | 'append' | null;
