// API dọn dẹp của F10 R9 / F12 R3d (Q-F10-2, Owner chốt 2026-12-17).
import { describe, expect, it } from 'vitest';
import {
  CLEANUP_LIMITS,
  ENGINE_COMMANDS,
  ENGINE_QUERIES,
  ProjectCleanupWorktreesInputSchema,
  ProjectCleanupWorktreesOutputSchema,
  ProjectDeleteRemoteBranchesInputSchema,
  ProjectDeleteRemoteBranchesOutputSchema,
  ProjectRemoteBranchesOutputSchema,
  REMOTE_BRANCH_PR_STATES,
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
    for (const branches of [[], ['main'], ['refs/heads/aidev/mui/1-a'], Array(CLEANUP_LIMITS.maxDeleteBranches + 1).fill('aidev/mui/1-a')]) {
      expect(ProjectDeleteRemoteBranchesInputSchema.safeParse({ projectId: PID, branches }).success).toBe(false);
    }
    expect(
      ProjectDeleteRemoteBranchesOutputSchema.safeParse({ deleted: ['aidev/mui/1-a'], failed: [{ branch: 'aidev/mui/2-b', error: 'x' }] }).success,
    ).toBe(true);
  });

  it('trạng thái PR của RemoteBranch trùng với danh sách của API', () => {
    const states: RemoteBranch['pr'][] = [...REMOTE_BRANCH_PR_STATES];
    expect(states).toEqual(['open', 'merged', 'closed', 'none', 'unknown']);
    // Port trả kết quả từng branch, cùng hình dạng với đáp của API.
    const res: RemoteBranchDeleteResult = { deleted: ['aidev/mui/1-a'], failed: [{ branch: 'aidev/mui/2-b', error: 'push_rejected' }] };
    expect(ProjectDeleteRemoteBranchesOutputSchema.safeParse(res).success).toBe(true);
  });
});
