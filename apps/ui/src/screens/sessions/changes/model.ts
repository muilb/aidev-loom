// Ký hiệu trạng thái file của tab Thay đổi (F03 R5), như cột trạng thái của `git status`; tên trạng thái đi kèm cho
// trình đọc màn hình (NFR-09: màu chỉ bổ trợ).
import type { DIFF_FILE_STATUSES, DiffFileView } from '@aidev/contracts';

export const FILE_STATUS_SYMBOL: Record<(typeof DIFF_FILE_STATUSES)[number], string> = {
  added: 'A',
  modified: 'M',
  deleted: 'D',
  renamed: 'R',
  copied: 'C',
  type_changed: 'T',
};

/** Tổng số file của diff (cả phần vượt trần 500 file) — số hiện trên tab. */
export function diffFileCount(d: { files: readonly DiffFileView[]; moreFiles: number }): number {
  return d.files.length + d.moreFiles;
}

/** Tổng dòng thêm / xoá của các file có trong danh sách (file nhị phân không có số dòng). */
export function diffTotals(files: readonly DiffFileView[]): { added: number; deleted: number } {
  return files.reduce((n, f) => ({ added: n.added + (f.added ?? 0), deleted: n.deleted + (f.deleted ?? 0) }), { added: 0, deleted: 0 });
}

export type HunkLineKind = 'add' | 'del' | 'hunk' | 'ctx';

/**
 * Dòng của phần thân diff, bỏ phần tiêu đề trước `@@` đầu tiên (`diff --git`, `index`, `old mode`, `rename from`,
 * `--- a/…`, `+++ b/…`): contract chưa chốt `hunks` có tiêu đề hay không, adapter git trả nguyên `git diff -p`.
 * Không có `@@` (đổi tên 100 %, chỉ đổi quyền) → `[]`.
 */
export function hunkBodyLines(hunks: string): string[] {
  const lines = hunks.replace(/\n$/, '').split('\n');
  const first = lines.findIndex((l) => l.startsWith('@@'));
  return first < 0 ? [] : lines.slice(first);
}

/** Cột số dòng (bản cũ, bản mới) của từng dòng diff (R5), canh phải; tiêu đề hunk và `\ No newline…` để trống. */
export function hunkLineNumbers(lines: readonly string[]): string[] {
  let o = 0;
  let n = 0;
  const pairs = lines.map((line): [string, string] => {
    const head = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (head) {
      o = Number(head[1]);
      n = Number(head[2]);
    }
    if (line.startsWith('@@') || line.startsWith('\\')) return ['', ''];
    return [line.startsWith('+') ? '' : String(o++), line.startsWith('-') ? '' : String(n++)];
  });
  const width = Math.max(...pairs.flat().map((x) => x.length));
  return pairs.map(([x, y]) => `${x.padStart(width)} ${y.padStart(width)} `);
}

/**
 * Kiểu từng dòng của unified diff để tô màu (ký hiệu `+` / `-` vẫn hiện nên không chỉ dựa vào màu). Dòng tiêu đề
 * file (`diff`, `index`, `---`, `+++`) chỉ có trước `@@` đầu tiên; trong thân hunk, `--- x` là xoá dòng `-- x`
 * (comment SQL / Lua) và `+++ x` là thêm dòng `++ x`.
 */
export function hunkLineKinds(lines: readonly string[]): HunkLineKind[] {
  let inHunk = false;
  return lines.map((line) => {
    if (line.startsWith('@@')) {
      inHunk = true;
      return 'hunk';
    }
    if (!inHunk) return 'hunk';
    if (line.startsWith('+')) return 'add';
    if (line.startsWith('-')) return 'del';
    return 'ctx';
  });
}
