// T-12-32: logic thuần của phần dung lượng ở tab Repo lớn (F12 R3d): kết quả `project.diskUsage` → mô tả ô, luật hỏi lại.
import { describe, expect, it } from 'vitest';
import { DISK_USAGE_POLL_MS, type DiskUsage, diskUsagePollMs, diskUsageView } from '../src/screens/projects/disk-usage-model.ts';

const WT = { bytes: 3072, files: 40, complete: true, count: 2 };
const CACHE = { bytes: 500, files: 1, complete: false };
const usage = (state: DiskUsage['state'], withNumbers: boolean): DiskUsage =>
  withNumbers ? { state, measuredAt: 7, worktrees: WT, cache: CACHE } : { state, measuredAt: null, worktrees: null, cache: null };

describe('diskUsageView', () => {
  it('chờ lần đầu → hai ô "đang đo", chưa có nút "Đo lại"', () => {
    expect(diskUsageView({ status: 'pending' })).toEqual({ worktrees: { kind: 'measuring' }, cache: { kind: 'measuring' }, measuredAt: null, canRemeasure: false });
  });

  it('query lỗi: `unsupported` → "chưa có"; mã khác → lỗi đọc kèm mã', () => {
    expect(diskUsageView({ status: 'error', code: 'unsupported' }).cache).toEqual({ kind: 'unavailable' });
    expect(diskUsageView({ status: 'error', code: 'internal' })).toMatchObject({ worktrees: { kind: 'readError', code: 'internal' }, canRemeasure: false });
  });

  it('chưa có số: `measuring` → đang đo; `failed` → không đo được', () => {
    expect(diskUsageView({ status: 'ok', data: usage('measuring', false) }).worktrees).toEqual({ kind: 'measuring' });
    expect(diskUsageView({ status: 'ok', data: usage('failed', false) })).toMatchObject({ worktrees: { kind: 'failed' }, cache: { kind: 'failed' }, measuredAt: null });
  });

  it('có số: "ít nhất" khi dừng ở trần, số worktree; ghi chú theo trạng thái; "Đo lại" tắt khi đang đo', () => {
    const ready = diskUsageView({ status: 'ok', data: usage('ready', true) });
    expect(ready).toEqual({
      worktrees: { kind: 'value', bytes: 3072, atLeast: false, count: 2, note: null },
      cache: { kind: 'value', bytes: 500, atLeast: true, note: null },
      measuredAt: 7,
      canRemeasure: true,
    });
    const measuring = diskUsageView({ status: 'ok', data: usage('measuring', true) });
    expect(measuring).toMatchObject({ worktrees: { note: 'remeasuring' }, canRemeasure: false });
    const failed = diskUsageView({ status: 'ok', data: usage('failed', true) });
    expect(failed).toMatchObject({ cache: { kind: 'value', note: 'failed' }, canRemeasure: true });
  });
});

describe('diskUsagePollMs', () => {
  it('chỉ hỏi lại khi engine còn đang đo', () => {
    expect(diskUsagePollMs(usage('measuring', false))).toBe(DISK_USAGE_POLL_MS);
    expect(diskUsagePollMs(usage('ready', true))).toBe(false);
    expect(diskUsagePollMs(usage('failed', false))).toBe(false);
    expect(diskUsagePollMs(undefined)).toBe(false);
  });
});
