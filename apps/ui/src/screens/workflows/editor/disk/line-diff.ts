// So hai bản của workflow theo dòng (F05 R10; T-05-31), ra cùng dạng với `git diff` để dùng lại phần hiện của tab Thay đổi. Hàm thuần.
import type { MyDraft } from '../my-drafts.ts';
import { promptFiles } from '../prompt-files.ts';
import { fileKey } from '../yaml-text.ts';

const CONTEXT = 3;
/** Quá mức này thì không dò từng dòng: cả đoạn cũ rồi cả đoạn mới. */
const MAX_CELLS = 4_000_000;
export const MAX_SHOWN = 2000;

type Op = readonly [sign: ' ' | '-' | '+', line: string];

/** Dòng chung dài nhất của hai đoạn, bảng quy hoạch động. */
function middle(a: readonly string[], b: readonly string[]): Op[] {
  if (a.length * b.length > MAX_CELLS) return [...a.map((l): Op => ['-', l]), ...b.map((l): Op => ['+', l])];
  const w = b.length + 1;
  const best = new Uint16Array((a.length + 1) * w);
  const at = (i: number, j: number) => best[i * w + j] ?? 0;
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) best[i * w + j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  }
  const out: Op[] = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    const [x, y] = [a[i], b[j]];
    if (x !== undefined && x === y) {
      out.push([' ', x]);
      i++;
      j++;
    } else if (x !== undefined && (y === undefined || at(i + 1, j) >= at(i, j + 1))) {
      out.push(['-', x]);
      i++;
    } else {
      out.push(['+', y ?? '']);
      j++;
    }
  }
  return out;
}

function ops(a: readonly string[], b: readonly string[]): Op[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const same = (lines: readonly string[]) => lines.map((l): Op => [' ', l]);
  return [...same(a.slice(0, start)), ...middle(a.slice(start, a.length - end), b.slice(start, b.length - end)), ...same(a.slice(a.length - end))];
}

const linesOf = (text: string) => (text === '' ? [] : text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n'));

/** Các đoạn khác nhau, kèm vài dòng xung quanh; mỗi đoạn mở đầu bằng `@@ -<dòng> +<dòng> @@`. Không khác dòng nào → rỗng. */
export function diffLines(before: string, after: string): string[] {
  const all = ops(linesOf(before), linesOf(after));
  const near = all.map(() => false);
  all.forEach(([sign], i) => {
    if (sign !== ' ') near.fill(true, Math.max(0, i - CONTEXT), i + CONTEXT + 1);
  });
  const out: string[] = [];
  let [a, b] = [1, 1];
  all.forEach(([sign, line], i) => {
    if (near[i]) {
      if (!near[i - 1]) out.push(`@@ -${a} +${b} @@`);
      out.push(sign + line);
    }
    if (sign !== '+') a++;
    if (sign !== '-') b++;
  });
  return out;
}

export interface FileDiff {
  /** null = file workflow. */
  path: string | null;
  /** File prompt chỉ có ở một bên. */
  only: 'disk' | 'mine' | null;
  /** Rỗng = chỉ khác cách xuống dòng. */
  lines: string[];
  truncated: boolean;
}

/** Những file khác nhau giữa bản trên đĩa (`-`) và bản đang sửa (`+`). Prompt không còn dùng thì không tính vào bản đang sửa. */
export function compareDrafts(disk: MyDraft, mine: MyDraft): FileDiff[] {
  const ours = new Map(promptFiles(mine, disk).filter((f) => f.text !== null && (f.used || f.typed)).map((f) => [f.key, f]));
  const theirs = new Map(disk.prompts.map((p) => [fileKey(p.path), p]));
  const one = (path: string | null, before: string | undefined, after: string | undefined): FileDiff[] => {
    if (before === after) return [];
    const lines = diffLines(before ?? '', after ?? '');
    return [{ path, only: after === undefined ? 'disk' : before === undefined ? 'mine' : null, lines: lines.slice(0, MAX_SHOWN), truncated: lines.length > MAX_SHOWN }];
  };
  const keys = [...new Set([...ours.keys(), ...theirs.keys()])];
  return [
    ...one(null, disk.yaml, mine.yaml),
    ...keys.flatMap((key) => one(ours.get(key)?.path ?? theirs.get(key)?.path ?? key, theirs.get(key)?.text, ours.get(key)?.text ?? undefined)),
  ];
}
