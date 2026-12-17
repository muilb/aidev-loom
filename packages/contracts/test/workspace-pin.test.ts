// Ghim gitdir và ảnh chụp cấu hình git của worktree session (review #225, #232).
import { describe, expect, it } from 'vitest';
import {
  GIT_CONFIG_SNAPSHOT_LIMITS,
  GitConfigSnapshotSchema,
  WorkspaceInfoSchema,
  type GitWorkspacePort,
  type PinnedGitWorkspacePort,
  type WorkspaceErrorReason,
} from '../src/index.ts';

const WT = 'C:\\Users\\dev\\.aidev\\worktrees\\01J0000000000000000000000A';
const snap = {
  worktree: WT,
  files: [
    { path: 'C:\\repo\\.git\\config', exists: true, entries: { 'filter.lfs.process': ['git-lfs filter-process'], 'credential.helper': ['manager'] } },
    { path: 'C:\\repo\\.git\\config.worktree', exists: false, entries: {} },
  ],
  modulesDirs: ['C:\\repo\\.git\\worktrees\\01J0000000000000000000000A\\modules'],
};
const info = {
  path: WT,
  branch: 'aidev/mui/12-sua-loi-dang-nhap',
  baseSha: 'a'.repeat(40),
  baseBranch: 'main',
  baseRef: 'origin/main',
  lfs: true,
  submodules: true,
  gitDir: 'C:\\repo\\.git\\worktrees\\01J0000000000000000000000A',
  gitConfig: snap,
};

describe('ảnh chụp cấu hình git (`GitConfigSnapshotSchema`)', () => {
  it('nhận ảnh chụp hợp lệ; khoá có nhiều giá trị giữ thứ tự', () => {
    expect(GitConfigSnapshotSchema.safeParse(snap).success).toBe(true);
    const multi = { ...snap, files: [{ path: 'C:\\g', exists: true, entries: { 'include.path': ['a.inc', 'b.inc'] } }] };
    expect(GitConfigSnapshotSchema.parse(multi).files[0]?.entries['include.path']).toEqual(['a.inc', 'b.inc']);
  });

  it('trường lạ, khoá không có giá trị, quá trần → lỗi', () => {
    expect(GitConfigSnapshotSchema.safeParse({ ...snap, raw: 'x' }).success).toBe(false);
    expect(GitConfigSnapshotSchema.safeParse({ ...snap, files: [{ path: 'C:\\g', exists: true, entries: { 'core.pager': [] } }] }).success).toBe(false);
    expect(GitConfigSnapshotSchema.safeParse({ ...snap, files: [{ path: 'C:\\g', entries: {} }] }).success).toBe(false);
    const many = Array.from({ length: GIT_CONFIG_SNAPSHOT_LIMITS.files + 1 }, (_, i) => ({ path: `C:\\f${i}`, exists: false, entries: {} }));
    expect(GitConfigSnapshotSchema.safeParse({ ...snap, files: many }).success).toBe(false);
  });
});

describe('`sessions.workspace_json` giữ gitdir đã ghim và ảnh chụp', () => {
  it('bắt buộc `gitDir` và `gitConfig`', () => {
    expect(WorkspaceInfoSchema.safeParse(info).success).toBe(true);
    const { gitDir: _d, ...noDir } = info;
    const { gitConfig: _c, ...noCfg } = info;
    expect(WorkspaceInfoSchema.safeParse(noDir).success).toBe(false);
    expect(WorkspaceInfoSchema.safeParse(noCfg).success).toBe(false);
    expect(WorkspaceInfoSchema.safeParse({ ...info, gitDir: '' }).success).toBe(false);
  });
});

describe('port `PinnedGitWorkspacePort`', () => {
  it('mở rộng `GitWorkspacePort`: thao tác trên worktree nhận `gitDir`, thêm `readHead`, `captureConfig`, `enforceConfig`', () => {
    const extra: Exclude<keyof PinnedGitWorkspacePort, keyof GitWorkspacePort>[] = ['readHead', 'captureConfig', 'enforceConfig'];
    expect(extra).toHaveLength(3);
    type CleanReq = Parameters<PinnedGitWorkspacePort['cleanTree']>[0];
    const req: CleanReq = { worktree: WT, gitDir: info.gitDir, keepDirs: ['node_modules'] };
    // @ts-expect-error thiếu gitDir
    const bad: CleanReq = { worktree: WT, keepDirs: [] };
    expect([req, bad]).toHaveLength(2);
  });

  it('`WorkspaceErrorReason` có `git_config_changed`', () => {
    const r: WorkspaceErrorReason = 'git_config_changed';
    expect(r).toBe('git_config_changed');
  });
});
