// `project.diskUsage` (F12 R3d, T-12-32): dung lượng worktree / cache dùng chung, trả ngay, đo nền.
import { describe, expect, it } from 'vitest';
import { DISK_USAGE_STATES, ENGINE_COMMANDS, ENGINE_QUERIES, ProjectDiskUsageInputSchema, ProjectDiskUsageOutputSchema } from '../src/index.ts';

const PID = '01J0000000000000000000000A';
const part = { bytes: 1024, files: 3, complete: true };

describe('project.diskUsage (F12 R3d)', () => {
  it('là query, không phải command', () => {
    expect(ENGINE_QUERIES['project.diskUsage']).toBeDefined();
    expect((ENGINE_COMMANDS as Record<string, unknown>)['project.diskUsage']).toBeUndefined();
  });

  it('input: projectId, refresh tuỳ chọn; không nhận trường lạ', () => {
    expect(ProjectDiskUsageInputSchema.safeParse({ projectId: PID }).success).toBe(true);
    expect(ProjectDiskUsageInputSchema.safeParse({ projectId: PID, refresh: true }).success).toBe(true);
    for (const bad of [{}, { projectId: PID, refresh: 'yes' }, { projectId: PID, path: 'C:\\x' }]) {
      expect(ProjectDiskUsageInputSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('output: chưa có số (đang đo lần đầu) → null; có số → bytes / files / complete, worktree kèm count', () => {
    expect(DISK_USAGE_STATES).toEqual(['measuring', 'ready', 'failed']);
    const first = { state: 'measuring', measuredAt: null, worktrees: null, cache: null };
    expect(ProjectDiskUsageOutputSchema.safeParse(first).success).toBe(true);
    const ready = { state: 'ready', measuredAt: 5, worktrees: { ...part, count: 2 }, cache: { ...part, complete: false } };
    expect(ProjectDiskUsageOutputSchema.safeParse(ready).success).toBe(true);
    expect(ProjectDiskUsageOutputSchema.safeParse({ ...ready, state: 'measuring' }).success).toBe(true);
    expect(ProjectDiskUsageOutputSchema.safeParse({ ...ready, state: 'failed' }).success).toBe(true);
  });

  it('output: từ chối số âm / lẻ, trạng thái lạ, thiếu trường, trường lạ', () => {
    const ready = { state: 'ready', measuredAt: 5, worktrees: { ...part, count: 2 }, cache: part };
    for (const bad of [
      { ...ready, state: 'done' },
      { ...ready, cache: { ...part, bytes: -1 } },
      { ...ready, cache: { ...part, files: 1.5 } },
      { ...ready, worktrees: part },
      { ...ready, cache: { ...part, path: 'C:\\x' } },
      { ...ready, worktrees: { ...part, count: 2, path: 'C:\\x' } },
      { state: 'ready', measuredAt: 5, worktrees: null },
      { ...ready, extra: 1 },
    ]) {
      expect(ProjectDiskUsageOutputSchema.safeParse(bad).success).toBe(false);
    }
  });
});
