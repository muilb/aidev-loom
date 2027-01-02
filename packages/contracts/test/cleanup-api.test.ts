// API dọn dẹp của F10 R9 / F12 R3d (Q-F10-2, Owner chốt 2026-12-17).
import { describe, expect, it } from 'vitest';
import {
  CLEANUP_DEFAULT_DAYS,
  CLEANUP_LIMITS,
  ENGINE_COMMANDS,
  ENGINE_QUERIES,
  ProjectCleanupWorktreesInputSchema,
  ProjectCleanupWorktreesOutputSchema,
  ProjectDeleteRemoteBranchesInputSchema,
  ProjectDeleteRemoteBranchesOutputSchema,
  ProjectRemoteBranchesInputSchema,
  ProjectRemoteBranchesOutputSchema,
  REMOTE_BRANCH_DELETE_ERRORS,
  REMOTE_BRANCH_PR_STATES,
  type GitWorkspacePort,
  type RemoteBranch,
  type RemoteBranchDeleteResult,
} from '../src/index.ts';

const PID = '01J0000000000000000000000A';
const SID = '01J0000000000000000000000B';
const SHA = 'a'.repeat(40);

describe('API dọn dẹp (F10 R9, Q-F10-2)', () => {
  it('có trong ENGINE_COMMANDS / ENGINE_QUERIES với tên đã chốt', () => {
    expect(ENGINE_COMMANDS['project.cleanupWorktrees']).toBeDefined();
    expect(ENGINE_COMMANDS['project.deleteRemoteBranches']).toBeDefined();
    expect(ENGINE_QUERIES['project.remoteBranches']).toBeDefined();
  });

  it('project.cleanupWorktrees: olderThanDays nguyên ≥ 1, dryRun bắt buộc, không nhận trường lạ', () => {
    const ok = { projectId: PID, olderThanDays: 14, dryRun: true };
    expect(ProjectCleanupWorktreesInputSchema.safeParse(ok).success).toBe(true);
    for (const bad of [
      { ...ok, olderThanDays: 0 },
      { ...ok, olderThanDays: 1.5 },
      { ...ok, olderThanDays: CLEANUP_LIMITS.maxDays + 1 },
      { projectId: PID, olderThanDays: 3 },
      { ...ok, deleteBranches: true },
    ]) {
      expect(ProjectCleanupWorktreesInputSchema.safeParse(bad).success).toBe(false);
    }
    const item = { sessionId: SID, path: 'C:\\aidev\\worktrees\\x', branch: 'aidev/mui/1-a', endedAt: 1, sizeBytes: null, removed: false };
    expect(ProjectCleanupWorktreesOutputSchema.safeParse({ dryRun: true, items: [item], truncated: false }).success).toBe(true);
    expect(ProjectCleanupWorktreesOutputSchema.safeParse({ dryRun: true, items: [item] }).success).toBe(false);
    expect(ProjectCleanupWorktreesOutputSchema.safeParse({ dryRun: false, items: [{ ...item, removed: false, error: 'lock_busy' }], truncated: true }).success).toBe(true);
    expect(ProjectCleanupWorktreesOutputSchema.safeParse({ dryRun: true, items: [{ ...item, branch: 'main' }], truncated: false }).success).toBe(false);
    // T-10-44: thư mục tạo dở, và thứ lạ làm app không gỡ.
    const one = (o: object) => ProjectCleanupWorktreesOutputSchema.safeParse({ dryRun: false, items: [{ ...item, removed: false, ...o }], truncated: false }).success;
    expect([one({ unfinished: 'session_gone' }), one({ unfinished: 'session_ended', foreign: { reason: 'file', path: 'a.md' } }), one({ foreign: { reason: 'commit' } })]).toEqual([true, true, true]);
    // Lần gỡ gửi kèm đúng các mục đã xem.
    const { sizeBytes: _size, removed: _removed, ...seen } = item;
    const input = (expected: unknown) => ProjectCleanupWorktreesInputSchema.safeParse({ projectId: PID, olderThanDays: 30, dryRun: false, expected }).success;
    expect([input([]), input([seen, { ...seen, unfinished: 'session_gone' }]), one({ changed: true })]).toEqual([true, true, true]);
    expect([input([{ ...seen, removed: false }]), input([{ path: seen.path }]), input(Array(501).fill(seen)), one({ changed: false })]).toEqual([false, false, false, false]);
    expect([one({ unfinished: true }), one({ foreign: 'a.md' }), one({ foreign: { reason: 'khác' } })]).toEqual([false, false, false]);
  });

  it('project.remoteBranches / deleteRemoteBranches: chỉ branch dạng aidev/<user>/…', () => {
    const b = { branch: 'aidev/mui/12-them-a', sha: SHA, pr: 'merged', sessionId: SID, sessionEndedAt: 5 };
    expect(ProjectRemoteBranchesOutputSchema.safeParse({ user: 'mui', items: [b, { ...b, pr: 'none', sessionId: null, sessionEndedAt: null }], truncated: false }).success).toBe(true);
    expect(ProjectRemoteBranchesOutputSchema.safeParse({ user: 'mui', items: [b] }).success).toBe(false);
    for (const user of ['Mui LB', 'mui/x', '']) {
      expect(ProjectRemoteBranchesOutputSchema.safeParse({ user, items: [], truncated: false }).success).toBe(false);
    }
    expect(ProjectRemoteBranchesOutputSchema.safeParse({ user: 'mui', items: [{ ...b, branch: 'aidev/mui/wip' }], truncated: false }).success).toBe(false);
    expect(ProjectRemoteBranchesOutputSchema.safeParse({ user: 'mui', items: [{ ...b, pr: 'draft' }], truncated: false }).success).toBe(false);

    expect(ProjectDeleteRemoteBranchesInputSchema.safeParse({ projectId: PID, branches: ['aidev/mui/1-a'] }).success).toBe(true);
    // T-10-75: branch của PR bài học cũng dọn được; tên gần giống thì không.
    const clean = (branch: string) => ProjectDeleteRemoteBranchesInputSchema.safeParse({ projectId: PID, branches: [branch], expectedShas: { [branch]: SHA } }).success;
    expect(['memory-12', 'memory-abc', 'memory-1-x', 'memory-0', 'wip'].map((n) => clean(`aidev/mui/${n}`))).toEqual([true, false, false, false, false]);
    for (const branches of [[], ['main'], ['refs/heads/aidev/mui/1-a'], Array(CLEANUP_LIMITS.maxDeleteBranches + 1).fill('aidev/mui/1-a')]) {
      expect(ProjectDeleteRemoteBranchesInputSchema.safeParse({ projectId: PID, branches }).success).toBe(false);
    }
    expect(
      ProjectDeleteRemoteBranchesOutputSchema.safeParse({ deleted: ['aidev/mui/1-a'], failed: [{ branch: 'aidev/mui/2-b', error: 'x' }] }).success,
    ).toBe(true);
  });

  it('AC-10-19 project.remoteBranches: input nhận olderThanDays tuỳ chọn (R9 "không PR + quá N ngày")', () => {
    const input = ENGINE_QUERIES['project.remoteBranches'].input;
    expect(input).toBe(ProjectRemoteBranchesInputSchema);
    expect(input.safeParse({ projectId: PID }).success).toBe(true);
    expect(input.safeParse({ projectId: PID, olderThanDays: 7 }).success).toBe(true);
    for (const olderThanDays of [0, 1.5, CLEANUP_LIMITS.maxDays + 1, '7']) {
      expect(input.safeParse({ projectId: PID, olderThanDays }).success).toBe(false);
    }
    expect(input.safeParse({ projectId: PID, extra: 1 }).success).toBe(false);
    expect(CLEANUP_DEFAULT_DAYS).toBeGreaterThanOrEqual(1);
    expect(CLEANUP_DEFAULT_DAYS).toBeLessThanOrEqual(CLEANUP_LIMITS.maxDays);
  });

  it('AC-10-19 project.deleteRemoteBranches: sha mong đợi theo từng branch (chỉ thêm, request cũ vẫn hợp lệ)', () => {
    const base = { projectId: PID, branches: ['aidev/mui/1-a', 'aidev/mui/2-b'] };
    expect(ProjectDeleteRemoteBranchesInputSchema.safeParse(base).success).toBe(true);
    const ok = { ...base, expectedShas: { 'aidev/mui/1-a': SHA }, olderThanDays: 14 };
    const parsed = ProjectDeleteRemoteBranchesInputSchema.safeParse(ok);
    expect(parsed.success && parsed.data.expectedShas).toEqual({ 'aidev/mui/1-a': SHA });
    expect(ProjectDeleteRemoteBranchesInputSchema.safeParse({ ...base, expectedShas: {} }).success).toBe(true);
    expect(ProjectDeleteRemoteBranchesInputSchema.safeParse({ ...base, expectedShas: { 'aidev/mui/1-a': 'b'.repeat(64) } }).success).toBe(true);
    for (const expectedShas of [
      { 'aidev/mui/3-c': SHA }, // khoá không thuộc branches
      { main: SHA }, // ngoài dạng R1
      { 'aidev/mui/1-a': 'abc' }, // sha ngắn
      { 'aidev/mui/1-a': 'G'.repeat(40) }, // không phải hex thường
      { 'aidev/mui/1-a': null },
    ]) {
      expect(ProjectDeleteRemoteBranchesInputSchema.safeParse({ ...base, expectedShas }).success).toBe(false);
    }
    expect(ProjectDeleteRemoteBranchesInputSchema.safeParse({ ...base, olderThanDays: 0 }).success).toBe(false);
    expect(ProjectDeleteRemoteBranchesInputSchema.safeParse({ ...base, extra: true }).success).toBe(false);
    expect(ENGINE_COMMANDS['project.deleteRemoteBranches'].input).toBe(ProjectDeleteRemoteBranchesInputSchema);
  });

  it('mã lỗi xoá branch: branch_moved, pr_open, pr_unknown, session_active, too_recent — nằm vừa output', () => {
    expect([...REMOTE_BRANCH_DELETE_ERRORS]).toEqual(['branch_moved', 'pr_open', 'pr_unknown', 'session_active', 'too_recent', 'base_branch']);
    const failed = REMOTE_BRANCH_DELETE_ERRORS.map((error, i) => ({ branch: `aidev/mui/${i + 1}-x`, error }));
    expect(ProjectDeleteRemoteBranchesOutputSchema.safeParse({ deleted: [], failed }).success).toBe(true);
    // Port nhận sha mong đợi tuỳ chọn: lời gọi cũ (không có expectedShas) vẫn đúng kiểu.
    type DeleteReq = Parameters<GitWorkspacePort['deleteRemoteBranches']>[0];
    const legacy: DeleteReq = { repo: 'r', user: 'mui', branches: ['aidev/mui/1-a'] };
    const leased: DeleteReq = { ...legacy, expectedShas: { 'aidev/mui/1-a': SHA } };
    expect(leased.expectedShas?.['aidev/mui/1-a']).toBe(SHA);
  });

  it('trạng thái PR của RemoteBranch trùng với danh sách của API', () => {
    const states: RemoteBranch['pr'][] = [...REMOTE_BRANCH_PR_STATES];
    expect(states).toEqual(['open', 'merged', 'closed', 'none', 'unknown']);
    // Port trả kết quả từng branch, cùng hình dạng với đáp của API.
    const res: RemoteBranchDeleteResult = { deleted: ['aidev/mui/1-a'], failed: [{ branch: 'aidev/mui/2-b', error: 'push_rejected' }] };
    expect(ProjectDeleteRemoteBranchesOutputSchema.safeParse(res).success).toBe(true);
  });
});
