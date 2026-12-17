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

export type HunkLineKind = 'add' | 'del' | 'hunk' | 'ctx';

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
