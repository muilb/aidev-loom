// Logic thuần của phần dung lượng ở tab Repo lớn (F12 R3d, T-12-32): kết quả `project.diskUsage` → mô tả từng ô, luật
// hỏi lại khi engine còn đang đo. Component chỉ vẽ theo mô tả này.
import type { ApiErrorCode, ApiOutput } from '@aidev/contracts';

export type DiskUsage = ApiOutput<'project.diskUsage'>;

/** Khoảng hỏi lại khi engine còn đang đo (ms). */
export const DISK_USAGE_POLL_MS = 1000;

/** Trạng thái query phía UI: đang chờ lần đầu, lỗi (mã), hoặc có kết quả của engine. */
export type DiskUsageLoad = { status: 'pending' } | { status: 'error'; code: ApiErrorCode } | { status: 'ok'; data: DiskUsage };

export type DiskUsageCell =
  | { kind: 'measuring' }
  /** Engine cũ chưa có query. */
  | { kind: 'unavailable' }
  | { kind: 'readError'; code: ApiErrorCode }
  /** Lần đo lỗi, chưa có số nào. */
  | { kind: 'failed' }
  /** Có số; `atLeast` = dừng ở trần đo; `note` = đang đo lại / lần đo sau lỗi (số là của lần trước). */
  | { kind: 'value'; bytes: number; atLeast: boolean; count?: number; note: 'remeasuring' | 'failed' | null };

export interface DiskUsageView {
  worktrees: DiskUsageCell;
  cache: DiskUsageCell;
  /** Lúc đo gần nhất có số; null = chưa có (không hiện dòng "Đo lúc" và nút "Đo lại"). */
  measuredAt: number | null;
  /** Nút "Đo lại" bấm được (engine không đang đo). */
  canRemeasure: boolean;
}

function cell(load: DiskUsageLoad, part: { bytes: number; complete: boolean; count?: number } | null): DiskUsageCell {
  if (load.status === 'pending') return { kind: 'measuring' };
  if (load.status === 'error') return load.code === 'unsupported' ? { kind: 'unavailable' } : { kind: 'readError', code: load.code };
  const { state } = load.data;
  if (part === null) return state === 'failed' ? { kind: 'failed' } : { kind: 'measuring' };
  const note = state === 'measuring' ? 'remeasuring' : state === 'failed' ? 'failed' : null;
  return { kind: 'value', bytes: part.bytes, atLeast: !part.complete, ...(part.count !== undefined ? { count: part.count } : {}), note };
}

export function diskUsageView(load: DiskUsageLoad): DiskUsageView {
  const data = load.status === 'ok' ? load.data : null;
  return {
    worktrees: cell(load, data?.worktrees ?? null),
    cache: cell(load, data?.cache ?? null),
    measuredAt: data?.measuredAt ?? null,
    canRemeasure: data !== null && data.state !== 'measuring',
  };
}

/** Còn `measuring` thì hỏi lại sau `DISK_USAGE_POLL_MS`; còn lại thôi hỏi. */
export function diskUsagePollMs(data: DiskUsage | undefined): number | false {
  return data?.state === 'measuring' ? DISK_USAGE_POLL_MS : false;
}
