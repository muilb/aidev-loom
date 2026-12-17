// Ghim gitdir và ảnh chụp cấu hình git của worktree session (review #225, #232).
import { describe, expect, it } from 'vitest';
import {
  GIT_CONFIG_SNAPSHOT_LIMITS,
  GitConfigSnapshotSchema,
  isSecretGitConfigKey,
  WorkspaceInfoSchema,
  type GitWorkspacePort,
  type PinnedGitWorkspacePort,
  type WorkspaceErrorReason,
} from '../src/index.ts';

const WT = 'C:\\Users\\dev\\.aidev\\worktrees\\01J0000000000000000000000A';
const H = 'b'.repeat(64);
const snap = {
  worktree: WT,
  salt: '0123456789abcdef0123456789abcdef',
  files: [
    { path: 'C:\\repo\\.git\\config', scope: 'repo', exists: true, entries: { 'filter.lfs.process': ['git-lfs filter-process'], 'credential.helper': [{ sha256: H }] } },
    { path: 'C:\\repo\\.git\\config.worktree', scope: 'repo', exists: false, entries: {} },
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
    const multi = { ...snap, files: [{ path: 'C:\\g', scope: 'global', exists: true, entries: { 'include.path': ['a.inc', 'b.inc'] } }] };
    expect(GitConfigSnapshotSchema.parse(multi).files[0]?.entries['include.path']).toEqual(['a.inc', 'b.inc']);
  });

  it('giá trị băm: đúng 64 ký tự hex thường; không có muối hay muối sai dạng → lỗi', () => {
    const withHash = (v: unknown) => ({ ...snap, files: [{ path: 'C:\\g', scope: 'global', exists: true, entries: { 'remote.origin.url': [v] } }] });
    expect(GitConfigSnapshotSchema.safeParse(withHash({ sha256: H })).success).toBe(true);
    expect(GitConfigSnapshotSchema.safeParse(withHash({ sha256: 'B'.repeat(64) })).success).toBe(false);
    expect(GitConfigSnapshotSchema.safeParse(withHash({ sha256: H, raw: 'x' })).success).toBe(false);
    const { salt: _s, ...noSalt } = snap;
    expect(GitConfigSnapshotSchema.safeParse(noSalt).success).toBe(false);
    expect(GitConfigSnapshotSchema.safeParse({ ...snap, salt: 'xyz' }).success).toBe(false);
  });

  it('khoá dễ chứa bí mật (`isSecretGitConfigKey`)', () => {
    for (const k of ['remote.origin.url', 'remote.up.pushurl', 'remote.origin.proxy', 'submodule.lib.url', 'url.https://t@h/.insteadof', 'url.x.pushinsteadof', 'http.extraheader', 'http.https://h/.extraheader', 'http.proxy', 'credential.helper', 'credential.https://h.username']) {
      expect(isSecretGitConfigKey(k), k).toBe(true);
    }
    for (const k of ['filter.lfs.clean', 'core.sshcommand', 'include.path', 'remote.origin.fetch', 'http.sslverify', 'core.hookspath']) {
      expect(isSecretGitConfigKey(k), k).toBe(false);
    }
  });

  it('trường lạ, khoá không có giá trị, quá trần → lỗi', () => {
    expect(GitConfigSnapshotSchema.safeParse({ ...snap, raw: 'x' }).success).toBe(false);
    expect(GitConfigSnapshotSchema.safeParse({ ...snap, files: [{ path: 'C:\\g', scope: 'global', exists: true, entries: { 'core.pager': [] } }] }).success).toBe(false);
    expect(GitConfigSnapshotSchema.safeParse({ ...snap, files: [{ path: 'C:\\g', entries: {} }] }).success).toBe(false);
    expect(GitConfigSnapshotSchema.safeParse({ ...snap, files: [{ path: 'C:\\g', exists: true, entries: {} }] }).success).toBe(false);
    expect(GitConfigSnapshotSchema.safeParse({ ...snap, files: [{ path: 'C:\\g', scope: 'system', exists: true, entries: {} }] }).success).toBe(false);
    const many = Array.from({ length: GIT_CONFIG_SNAPSHOT_LIMITS.files + 1 }, (_, i) => ({ path: `C:\\f${i}`, scope: 'repo', exists: false, entries: {} }));
    expect(GitConfigSnapshotSchema.safeParse({ ...snap, files: many }).success).toBe(false);
  });
});

describe('`sessions.workspace_json` giữ gitdir đã ghim và ảnh chụp', () => {
  it('nhận `gitDir` và `gitConfig`; workspace của session cũ (thiếu cả hai) vẫn đọc được', () => {
    expect(WorkspaceInfoSchema.safeParse(info).success).toBe(true);
    const { gitDir: _d, gitConfig: _c, ...old } = info;
    expect(WorkspaceInfoSchema.safeParse(old).success).toBe(true);
    expect(WorkspaceInfoSchema.safeParse({ ...info, gitDir: '' }).success).toBe(false);
    expect(WorkspaceInfoSchema.safeParse({ ...info, gitConfig: { ...snap, raw: 'x' } }).success).toBe(false);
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
    const sparseReq: CleanReq = { ...req, sparse: ['src', 'docs/api'] };
    type EnforceReq = Parameters<PinnedGitWorkspacePort['enforceConfig']>[0];
    const enf: EnforceReq = { worktree: WT, gitDir: info.gitDir, snapshot: GitConfigSnapshotSchema.parse(snap) };
    // @ts-expect-error enforceConfig cần gitDir để kiểm commondir
    const enfBad: EnforceReq = { snapshot: enf.snapshot };
    expect([req, bad, sparseReq, enf, enfBad]).toHaveLength(5);
  });

  it('`WorkspaceErrorReason` có `git_config_changed`', () => {
    const r: WorkspaceErrorReason = 'git_config_changed';
    expect(r).toBe('git_config_changed');
  });
});
