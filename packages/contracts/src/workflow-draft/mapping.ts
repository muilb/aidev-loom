// App kiểm bảng "bước cũ → bước mới" do AI viết (F05 R13, AC-05-24; T-05-50), và tìm phần của quy trình cũ mà bảng không nhắc tới. Hàm thuần.
import type { RepoOutlineFile } from '../api/repo-outline.ts';
import type { WorkflowDraftBlock, WorkflowMapRow } from './block.ts';

/** `row` đếm từ 1, như thứ tự trên màn hình. */
export type WorkflowMapProblem =
  /** Bảng không có dòng nào, dù người dùng đưa quy trình có sẵn. */
  | { reason: 'no_map' }
  /** Thiếu kết luận. */
  | { reason: 'no_fit' }
  /** Bước trong YAML không có trong bảng và không ghi "thêm mới". */
  | { reason: 'step_missing'; step: string }
  /** Bảng nhắc tới bước không có trong YAML. */
  | { reason: 'step_unknown'; step: string }
  /** Kết luận "hợp" khi dòng này app chưa làm được. */
  | { reason: 'fit_overstated'; row: number }
  /** File không nằm trong những file đã chọn, hay tiêu đề không có trong file. */
  | { reason: 'source_unknown'; row: number; path: string; heading?: string };

type Outline = Pick<RepoOutlineFile, 'path' | 'headings'> & Partial<Pick<RepoOutlineFile, 'unread' | 'moreHeadings'>>;
type Mapped = Pick<WorkflowDraftBlock, 'map' | 'added' | 'fit'>;

/** So tiêu đề không kể hoa thường, khoảng trắng và cách gõ dấu. */
const same = (a: string, b: string): boolean => {
  const key = (s: string) => s.normalize('NFC').replace(/\s+/gu, ' ').trim().toLowerCase();
  return key(a) === key(b);
};

/** App chưa làm được bước cũ này. */
export const mapRowUndone = (r: Pick<WorkflowMapRow, 'to' | 'manual'>): boolean => r.manual === true || r.to.length === 0;

/**
 * Lỗi của bảng. `steps`: `id` các bước trong YAML. `outlines`: mục lục các file người dùng đã chọn; rỗng = quy trình dán vào chat hay không
 * có. Không có quy trình cũ (bảng rỗng, không file nào), hay quy trình dán vào chat mà AI không ghi kết luận (nó không được dặn) → không kiểm gì.
 */
export function mappingProblems({ map, added = [], fit }: Mapped, steps: readonly string[], outlines: readonly Outline[]): WorkflowMapProblem[] {
  if (map.length === 0) return outlines.length === 0 ? [] : [{ reason: 'no_map' }];
  if (outlines.length === 0 && fit === undefined && !map.some((r) => r.source)) return [];
  const named = new Set([...map.flatMap((r) => r.to), ...added]);
  const files = new Map(outlines.map((o) => [o.path, o]));
  return [
    ...(fit === undefined ? [{ reason: 'no_fit' as const }] : []),
    ...steps.filter((s) => !named.has(s)).map((step) => ({ reason: 'step_missing' as const, step })),
    ...[...named].filter((s) => !steps.includes(s)).map((step) => ({ reason: 'step_unknown' as const, step })),
    ...map.flatMap((r, i) => (fit === 'full' && mapRowUndone(r) ? [{ reason: 'fit_overstated' as const, row: i + 1 }] : [])),
    ...map.flatMap(({ source }, i): WorkflowMapProblem[] => {
      if (source === undefined) return [];
      const file = files.get(source.path);
      // Mục lục không đủ (file quá lớn, quá nhiều tiêu đề) thì không nói được là tiêu đề sai.
      const partial = file?.unread !== undefined || (file?.moreHeadings ?? 0) > 0;
      const found = file !== undefined && (source.heading === undefined || partial || file.headings.some((h) => same(h.text, source.heading ?? '')));
      return found ? [] : [{ reason: 'source_unknown', row: i + 1, ...source }];
    }),
  ];
}

/** Phần của quy trình cũ mà bảng không nhắc tới; `heading` vắng = cả file. */
export interface UnusedPart { path: string; heading?: { level: number; text: string; line: number } }

/**
 * Tiêu đề không dòng nào nhắc tới. Dòng nhắc tới một tiêu đề thì các mục con của nó coi như đã dùng, và các mục cha chứa nó cũng vậy. Dòng chỉ
 * ghi file, không ghi tiêu đề, thì không tính là đã dùng các tiêu đề của file đó. File không có tiêu đề nào thì chỉ cần được nhắc tên.
 */
export function unusedParts(map: readonly WorkflowMapRow[], outlines: readonly Outline[]): UnusedPart[] {
  return outlines.flatMap(({ path, headings }): UnusedPart[] => {
    const named = map.filter((r) => r.source?.path === path);
    if (headings.length === 0 || named.length === 0) return named.length > 0 ? [] : [{ path }];
    const used = headings.map((h) => named.some((r) => r.source?.heading !== undefined && same(r.source.heading, h.text)));
    /** Vị trí ngay sau mục `i` và mọi mục con của nó. */
    const endOf = (i: number): number => {
      const end = headings.findIndex((h, k) => k > i && h.level <= (headings[i]?.level ?? 0));
      return end < 0 ? headings.length : end;
    };
    const covered = headings.map((_, i) => used.some((u, k) => u && ((k <= i && i < endOf(k)) || (i <= k && k < endOf(i)))));
    return headings.flatMap((heading, i) => (covered[i] ? [] : [{ path, heading }]));
  });
}
