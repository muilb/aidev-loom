// Ghim gitdir và ảnh chụp cấu hình git của worktree session (review #225, #232).
import { describe, expect, it } from 'vitest';
import {
  GIT_CONFIG_ERROR_CAUSES,
  GIT_CONFIG_ERROR_MESSAGE_MAX,
  GIT_CONFIG_SNAPSHOT_LIMITS,
  GitConfigErrorSchema,
  GitConfigFailureOutputSchema,
  GitConfigEnforceResultSchema,
  GitConfigSnapshotSchema,
  isSecretGitConfigKey,
  WorkspaceInfoSchema,
  type GitConfigEnforceResult,
  type GitConfigFailureOutput,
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
    // Trả kết quả có cấu trúc (review #234), không phải void
    const res: Awaited<ReturnType<PinnedGitWorkspacePort['enforceConfig']>> = { changes: [] };
    const asResult: GitConfigEnforceResult = res;
    expect([req, bad, sparseReq, enf, enfBad, asResult]).toHaveLength(6);
  });

  it('`WorkspaceErrorReason` có `git_config_changed`', () => {
    const r: WorkspaceErrorReason = 'git_config_changed';
    expect(r).toBe('git_config_changed');
  });
});

describe('trần số khoá và kết quả so (`GitConfigEnforceResultSchema`, review #234)', () => {
  const withKeys = (n: number) => ({
    ...snap,
    files: [{ path: 'C:\\g', scope: 'global', exists: true, entries: Object.fromEntries(Array.from({ length: n }, (_, i) => [`filter.f${i}.clean`, ['x']])) }],
  });

  it(`một file có tối đa ${GIT_CONFIG_SNAPSHOT_LIMITS.keys} khoá; vượt → lỗi`, () => {
    expect(GitConfigSnapshotSchema.safeParse(withKeys(GIT_CONFIG_SNAPSHOT_LIMITS.keys)).success).toBe(true);
    expect(GitConfigSnapshotSchema.safeParse(withKeys(GIT_CONFIG_SNAPSHOT_LIMITS.keys + 1)).success).toBe(false);
  });

  const F = 'C:\\repo\\.git\\config';
  it('thay đổi hợp lệ: khoá thường kèm giá trị mới; khoá bí mật, xoá, cả file, commondir thì không có giá trị', () => {
    const ok = GitConfigEnforceResultSchema.safeParse({
      changes: [
        { file: F, scope: 'repo', kind: 'added', key: 'filter.x.clean', values: ['sh -c evil'], restored: true },
        { file: F, scope: 'repo', kind: 'changed', key: 'remote.origin.url', restored: false },
        { file: F, scope: 'repo', kind: 'removed', key: 'core.sshcommand', restored: true },
        { file: 'C:\\Users\\dev\\.gitconfig', scope: 'global', kind: 'file', key: '', restored: false },
        { file: 'C:\\repo\\.git\\worktrees\\a\\commondir', scope: 'repo', kind: 'commondir', key: 'commondir', restored: true },
      ],
    });
    expect(ok.success).toBe(true);
    expect(GitConfigEnforceResultSchema.safeParse({ changes: [], truncated: false }).success).toBe(true);
  });

  it('không lộ giá trị khoá bí mật; `key` khớp `kind`; config toàn cục không bao giờ `restored`', () => {
    const one = (c: Record<string, unknown>) => GitConfigEnforceResultSchema.safeParse({ changes: [{ file: F, scope: 'repo', restored: false, ...c }] }).success;
    expect(one({ kind: 'changed', key: 'remote.origin.url', values: ['https://tok@h/r'] })).toBe(false);
    expect(one({ kind: 'added', key: 'http.sha256:' + H + '.extraheader', values: ['Authorization: x'] })).toBe(false);
    expect(one({ kind: 'removed', key: 'filter.x.clean', values: ['a'] })).toBe(false);
    expect(one({ kind: 'file', key: 'core.sshcommand' })).toBe(false);
    expect(one({ kind: 'commondir', key: '' })).toBe(false);
    expect(one({ kind: 'added', key: '' })).toBe(false);
    expect(one({ kind: 'added', key: 'filter.x.clean', scope: 'global', restored: true })).toBe(false);
    expect(one({ kind: 'added', key: 'filter.x.clean', values: [] })).toBe(false);
  });

  it('review #245 (a): khoá bí mật viết khác hoa thường vẫn là bí mật (fail-closed), không được kèm `values`', () => {
    for (const k of ['url.abc.insteadOf', 'Remote.Origin.URL', 'REMOTE.origin.URL', 'http.extraHeader', 'HTTP.https://h/.ExtraHeader', 'Credential.Helper', 'submodule.Lib.URL', 'remote.up.pushUrl']) {
      expect(isSecretGitConfigKey(k), k).toBe(true);
    }
    // Khoá thường viết hoa vẫn không phải bí mật.
    for (const k of ['Filter.X.Clean', 'core.sshCommand', 'remote.origin.Fetch']) {
      expect(isSecretGitConfigKey(k), k).toBe(false);
    }
    const one = (c: Record<string, unknown>) => GitConfigEnforceResultSchema.safeParse({ changes: [{ file: F, scope: 'repo', restored: false, ...c }] }).success;
    expect(one({ kind: 'added', key: 'url.abc.insteadOf', values: ['https://user:pw@host/'] })).toBe(false);
    expect(one({ kind: 'changed', key: 'Remote.Origin.URL', values: ['https://tok@h/r'] })).toBe(false);
    expect(one({ kind: 'changed', key: 'Remote.Origin.URL' })).toBe(true);
  });

  it('review #245 (b): `changed` / `removed` của khoá chỉ lưu băm không được `restored: true`', () => {
    const one = (c: Record<string, unknown>) => GitConfigEnforceResultSchema.safeParse({ changes: [{ file: F, scope: 'repo', ...c }] }).success;
    for (const key of ['remote.origin.url', 'credential.helper', 'http.sha256:' + H + '.extraheader', 'Remote.Origin.URL']) {
      expect(one({ kind: 'changed', key, restored: true }), `changed ${key}`).toBe(false);
      expect(one({ kind: 'removed', key, restored: true }), `removed ${key}`).toBe(false);
      expect(one({ kind: 'changed', key, restored: false }), `changed ${key} false`).toBe(true);
    }
    // Khoá bí mật mới thêm gỡ được (không cần giá trị cũ); khoá thường đổi / xoá khôi phục được.
    expect(one({ kind: 'changed', key: 'remote.origin.url', restored: true, fromMemory: true })).toBe(true);
    expect(one({ kind: 'changed', key: 'remote.origin.url', scope: 'global', restored: true, fromMemory: true })).toBe(false);
    expect(one({ kind: 'added', key: 'credential.helper', restored: true })).toBe(true);
    expect(one({ kind: 'changed', key: 'core.sshcommand', restored: true })).toBe(true);
    expect(one({ kind: 'removed', key: 'filter.x.clean', restored: true })).toBe(true);
  });

  it('review #245 (c): `kind: \'file\'` không bao giờ `restored: true`', () => {
    const one = (c: Record<string, unknown>) => GitConfigEnforceResultSchema.safeParse({ changes: [{ file: F, scope: 'repo', ...c }] }).success;
    expect(one({ kind: 'file', key: '', restored: true })).toBe(false);
    expect(one({ kind: 'file', key: '', restored: false })).toBe(true);
    expect(one({ kind: 'commondir', key: 'commondir', restored: true })).toBe(true);
  });

  it(`tối đa ${GIT_CONFIG_SNAPSHOT_LIMITS.changes} thay đổi`, () => {
    const c = { file: F, scope: 'repo', kind: 'removed', key: 'filter.x.clean', restored: true };
    expect(GitConfigEnforceResultSchema.safeParse({ changes: Array(GIT_CONFIG_SNAPSHOT_LIMITS.changes).fill(c), truncated: true }).success).toBe(true);
    expect(GitConfigEnforceResultSchema.safeParse({ changes: Array(GIT_CONFIG_SNAPSHOT_LIMITS.changes + 1).fill(c) }).success).toBe(false);
  });
});

describe('lỗi cấu hình git trong `step_runs.output_json` (`GitConfigFailureOutputSchema`, T-10-08, F10 R2b)', () => {
  const F = 'C:\\repo\\.git\\config';
  const change = { file: F, scope: 'repo', kind: 'added', key: 'core.hookspath', values: ['x'], restored: true };
  const changed = { gitConfig: { changes: [change] }, gitConfigError: { cause: 'git_config_changed', message: 'Agent đổi cấu hình git: core.hookspath' } };
  const unchecked = { gitConfigError: { cause: 'git_config_unchecked', message: 'Không chụp được cấu hình git trước lượt agent: 513 khoá' } };

  it('nhận đúng hai dạng lõi ghi (đổi + kết quả so; không kiểm được, không kết quả); khoá khác của output bị bỏ qua', () => {
    expect([...GIT_CONFIG_ERROR_CAUSES]).toEqual(['git_config_changed', 'git_config_unchecked']);
    const a = GitConfigFailureOutputSchema.safeParse({ ...changed, summary: 'output một phần của bước' });
    expect(a.success).toBe(true);
    const typed: GitConfigFailureOutput | undefined = a.data;
    expect(typed?.gitConfig?.changes).toHaveLength(1);
    expect(GitConfigFailureOutputSchema.safeParse(unchecked).success).toBe(true);
    // Bước hội thoại gộp vào output cũ: còn `gitConfig` của lần dừng trước vẫn nhận.
    expect(GitConfigFailureOutputSchema.safeParse({ ...unchecked, gitConfig: changed.gitConfig }).success).toBe(true);
  });

  it('`cause` chỉ nhận giá trị đã biết; `gitConfigError` bắt buộc và không có khoá lạ', () => {
    expect(GitConfigErrorSchema.safeParse({ cause: 'git_config_other', message: 'x' }).success).toBe(false);
    expect(GitConfigErrorSchema.safeParse({ cause: 'git_config_unchecked', message: 'x', stack: 'at …' }).success).toBe(false);
    expect(GitConfigFailureOutputSchema.safeParse({ gitConfig: changed.gitConfig }).success).toBe(false);
  });

  it(`\`message\` không rỗng, tối đa ${GIT_CONFIG_ERROR_MESSAGE_MAX} ký tự (lõi cắt bằng \`slice\`)`, () => {
    const msg = (m: string) => GitConfigErrorSchema.safeParse({ cause: 'git_config_unchecked', message: m }).success;
    expect(msg('')).toBe(false);
    expect(msg('đ'.repeat(GIT_CONFIG_ERROR_MESSAGE_MAX))).toBe(true);
    expect(msg('đ'.repeat(GIT_CONFIG_ERROR_MESSAGE_MAX + 1))).toBe(false);
    expect(msg('x'.repeat(GIT_CONFIG_ERROR_MESSAGE_MAX + 50).slice(0, GIT_CONFIG_ERROR_MESSAGE_MAX))).toBe(true);
  });

  it('`git_config_changed` bắt buộc có kết quả so với ít nhất một thay đổi; kết quả so vẫn được kiểm chặt', () => {
    expect(GitConfigFailureOutputSchema.safeParse({ gitConfigError: changed.gitConfigError }).success).toBe(false);
    expect(GitConfigFailureOutputSchema.safeParse({ ...changed, gitConfig: { changes: [] } }).success).toBe(false);
    const leak = { ...change, kind: 'changed', key: 'remote.origin.url', values: ['https://tok@h/r'], restored: false };
    expect(GitConfigFailureOutputSchema.safeParse({ ...changed, gitConfig: { changes: [leak] } }).success).toBe(false);
  });
});
