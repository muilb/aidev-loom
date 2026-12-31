// Đổi hàng của bảng thành thẻ nháp theo cột người dùng đã chọn (F17 R47, R48, AC-17-59, AC-17-60). App không tự quy đổi, không tự cắt: chữ
// không dùng được thì trả lại nguyên văn để màn ghép cột hiện ra.
import { redactSecrets } from '../redact.ts';
import { type CardDraft, CardSizeSchema, DEFAULT_CARD_WORKFLOW } from './card.ts';
import { redactDraft } from './draft-check.ts';
import { DRAFT_LIMITS } from './draft.ts';
import type { ColumnUse, SkippedRow, TableRead, TableRow } from './table.ts';
import { rowText } from './table-read.ts';

export interface TableCardOptions {
  /** Cùng số phần tử với `columns`. */
  uses: readonly ColumnUse[];
  members: readonly { id: string; name: string }[];
  /** Người dùng đã trả lời tên lạ là ai; `null` = để trống người phụ trách. */
  people?: ReadonlyMap<string, string | null>;
  /** `at` của các hàng `group` mà người dùng vẫn muốn lấy. */
  keep?: ReadonlySet<number>;
}

export interface TableCard {
  at: number;
  draft: CardDraft;
  /** Chữ gốc ở ô cỡ khi không phải đúng S, M, L. */
  sizeText?: string;
  /** Tên ở ô người phụ trách khi chưa biết là ai, chữ rộng đã đổi về chữ thường gặp. */
  assigneeText?: string;
}

export interface TableCards {
  /** Quá số hàng một lần thì rỗng và `tooMany` là số thẻ đọc được: không lấy nửa bảng. */
  cards: TableCard[];
  tooMany?: number;
  skipped: SkippedRow[];
  /** Số thứ tự (từ 0) của cột có chữ mà chưa dùng tới. */
  unused: number[];
  /** Tên không khớp đúng một thành viên, mỗi tên một lần, kèm số thẻ. Rỗng khi `tooMany`. */
  unknownNames: { name: string; count: number }[];
}

/** Chữ rộng và chữ hẹp là một: `Ｍ` là cỡ M, khoảng trắng kiểu Nhật trong tên là khoảng trắng thường. */
const plain = (s: string): string => s.normalize('NFKC').replace(/\s+/g, ' ').trim();
const BULLET = /^(?:[-*•][ \t]+|[・●■□☐][ \t]*|\d{1,2}[.)][ \t]+)(?:\[ \][ \t]+)?/u;
const criteriaOf = (cell: string): string[] => cell.split('\n').map((l) => l.trim().replace(BULLET, '').trim()).filter((l) => l !== '');

/** Hàng chỉ có một ô có chữ là tiêu đề nhóm, khi bảng có từ ba cột và quá nửa số hàng có nhiều ô hơn. */
function groupRows(rows: readonly TableRow[]): ReadonlySet<TableRow> {
  const single = rows.filter((r) => r.cells.filter((c) => c.trim() !== '').length === 1);
  return new Set((rows[0]?.cells.length ?? 0) >= 3 && single.length * 2 < rows.length ? single : []);
}

function requestOf(cells: readonly string[], columns: readonly string[], uses: readonly ColumnUse[]): string {
  const main = cells.filter((_c, i) => uses[i] === 'request');
  const added = cells.flatMap((c, i) => (uses[i] !== 'append' || c.trim() === '' ? [] : [columns[i] ? `${columns[i]}: ${c.trim()}` : c]));
  return [...main, added.join('\n')].map((s) => s.trim()).filter((s) => s !== '').join('\n\n');
}

export function tableCards(table: TableRead, { uses, members, people, keep }: TableCardOptions): TableCards {
  const ids = new Map<string, string | null>();
  // Hai thành viên trùng tên: không đoán, phải hỏi.
  for (const m of members) ids.set(plain(m.name), ids.has(plain(m.name)) ? null : m.id);
  const groups = groupRows(table.rows);
  const skipped = [...table.skipped];
  const unknown = new Map<string, number>();
  const cards: TableCard[] = [];
  let count = 0;
  for (const row of table.rows) {
    const cell = (use: ColumnUse): string => row.cells[uses.indexOf(use)]?.trim() ?? '';
    const title = cell('title').split('\n').map((l) => l.trim()).filter((l) => l !== '').join(' ');
    if (title === '' || (groups.has(row) && !keep?.has(row.at))) {
      skipped.push({ at: row.at, reason: groups.has(row) ? 'group' : 'no_title', text: redactSecrets(rowText(row.cells)) });
      continue;
    }
    // Quá trần thì không lấy thẻ nào, nên từ đây chỉ đếm.
    if (++count > DRAFT_LIMITS.file) continue;
    const size = CardSizeSchema.safeParse(plain(cell('size'))).data ?? null;
    const name = plain(cell('assignee'));
    const known = ids.get(name) ?? people?.get(name);
    if (name !== '' && known === undefined) unknown.set(name, (unknown.get(name) ?? 0) + 1);
    cards.push({
      at: row.at,
      draft: redactDraft({
        title, request: requestOf(row.cells, table.columns, uses), criteria: criteriaOf(cell('criteria')), workflow: cell('workflow') || DEFAULT_CARD_WORKFLOW,
        size, mode: 'agent', assigneeId: known ?? null,
      }),
      ...(size === null && cell('size') !== '' && { sizeText: redactSecrets(cell('size')) }),
      ...(name !== '' && known === undefined && { assigneeText: name }),
    });
  }
  const tooMany = count > DRAFT_LIMITS.file;
  return {
    cards: tooMany ? [] : cards, ...(tooMany && { tooMany: count }),
    skipped: skipped.sort((a, b) => a.at - b.at),
    unused: table.columns.flatMap((_n, i) => ((uses[i] ?? null) === null && table.rows.some((r) => (r.cells[i] ?? '').trim() !== '') ? [i] : [])),
    unknownNames: tooMany ? [] : Array.from(unknown, ([name, n]) => ({ name, count: n })),
  };
}
