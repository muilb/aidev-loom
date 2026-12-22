// Báo cáo usage (F13 R7, T-13-17): ô nhập → `range` của `usage.report`, đọc khoá nhóm của engine (T-13-08), nhận ra danh sách
// nhóm bị cắt. Hàm thuần, không phụ thuộc React.
import { USAGE_DAY_RANGE_MAX_MS, type UsageGroupBy, type UsageReport } from '@aidev/contracts';
import { localDay } from './filter.ts';

/** Trần số nhóm mỗi lần đọc (INV-11, `UsageReportSchema.rows`). */
export const USAGE_ROWS_MAX = 500;
/** Khoảng mặc định: 7 ngày gần nhất, tính cả hôm nay. */
const DEFAULT_DAYS = 7;

export interface UsageDraft {
  groupBy: UsageGroupBy;
  /** Ngày địa phương `YYYY-MM-DD`; `''` = từ lượt đầu tiên. */
  from: string;
  /** `''` = tới hết hôm nay. */
  to: string;
}

/** Ngày địa phương `YYYY-MM-DD`, cùng dạng `<input type="date">` và khoá nhóm `day` của engine. */
export function dayKey(d: Date): string {
  return `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function defaultUsageDraft(now: Date): UsageDraft {
  return { groupBy: 'project', from: dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - DEFAULT_DAYS + 1)), to: dayKey(now) };
}

export type UsageRange = { ok: true; range: { from: number; to: number } } | { ok: false; error: 'rangeInvalid' | 'rangeTooLong' };

/** Contract đòi đủ hai đầu; nhóm theo ngày bị giới hạn 366 ngày nên báo ở đây, không gọi engine với input sai. */
export function toUsageRange(d: UsageDraft, now: Date): UsageRange {
  const from = localDay(d.from) ?? 0;
  const to = localDay(d.to, true) ?? localDay(dayKey(now), true) ?? now.getTime();
  if (from > to) return { ok: false, error: 'rangeInvalid' };
  if (d.groupBy === 'day' && to - from > USAGE_DAY_RANGE_MAX_MS) return { ok: false, error: 'rangeTooLong' };
  return { ok: true, range: { from, to } };
}

/**
 * Số lượt thuộc các nhóm không có trong `rows`. Contract không có cờ "đã cắt": đủ 500 dòng **và** tổng lượt của các dòng nhỏ
 * hơn `total.turns` thì có nhóm bị cắt (T-13-08); đúng 500 nhóm mà tổng khớp thì không.
 */
export function cutTurns({ rows, total }: Pick<UsageReport, 'rows' | 'total'>): number {
  if (rows.length < USAGE_ROWS_MAX) return 0;
  return Math.max(0, total.turns - rows.reduce((n, r) => n + r.turns, 0));
}

export type WorkflowKey =
  | { kind: 'none' }
  | { kind: 'app'; source: 'built-in' | 'user'; id: string }
  /** `projectId: ''` = dữ liệu lỗi (session không có `project_id`), hiện như một nhóm thường. */
  | { kind: 'project'; projectId: string; id: string }
  | { kind: 'raw'; key: string };

/** Khoá nhóm workflow: `<nguồn>:<id>` hoặc `project:<projectId>:<id>`; `''` = không có id. Dạng lạ → hiện nguyên khoá. */
export function parseWorkflowKey(key: string): WorkflowKey {
  if (key === '') return { kind: 'none' };
  const project = /^project:([^:]*):(.+)$/s.exec(key);
  if (project) return { kind: 'project', projectId: project[1] ?? '', id: project[2] ?? '' };
  const app = /^(built-in|user):(.+)$/s.exec(key);
  if (app) return { kind: 'app', source: app[1] === 'user' ? 'user' : 'built-in', id: app[2] ?? '' };
  return { kind: 'raw', key };
}
