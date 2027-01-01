import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  BaseConflictPayloadSchema,
  BaseStatusSchema,
  ENGINE_COMMANDS,
  GitCommitOutputSchema,
  GitCommitWithSchema,
  GitPrOutputSchema,
  GitPrWithSchema,
  isOwnBranch,
  ownBranchPrefix,
  PrCreatedPayloadSchema,
  PushedPayloadSchema,
  WorkspaceCreatedPayloadSchema,
  WorkspaceInfoSchema,
  WorkspacePinSchema,
  type GitWorkspacePort,
  type PushCheckedRequest,
  type WorkspaceErrorReason,
  type WorkspacePin,
} from '../src/index.ts';

const SHA = 'a'.repeat(40);
const SHA2 = 'b'.repeat(40);
const SID = '01J0000000000000000000000A';

const info = {
  path: 'C:\\Users\\dev\\.aidev\\worktrees\\01J0000000000000000000000A',
  branch: 'aidev/mui/12-sua-loi-dang-nhap',
  baseSha: SHA,
  baseBranch: 'main',
  baseRef: 'origin/main',
  fetchedAt: 1_700_000_000_000,
  lfs: false,
  submodules: false,
  gitDir: 'C:\\repo\\.git\\worktrees\\01J0000000000000000000000A',
  gitConfig: { worktree: 'C:\\Users\\dev\\.aidev\\worktrees\\01J0000000000000000000000A', salt: '0'.repeat(32), files: [], modulesDirs: [] },
};

describe('`sessions.workspace_json` (F10 §6)', () => {
  it('bản ghi đủ trường hợp lệ; base local không có `fetchedAt`', () => {
    expect(WorkspaceInfoSchema.safeParse(info).success).toBe(true);
    const { fetchedAt: _f, ...local } = info;
    expect(WorkspaceInfoSchema.safeParse({ ...local, baseRef: 'main' }).success).toBe(true);
    expect(WorkspaceInfoSchema.safeParse({ ...info, fetchStale: true, sparse: ['src/app'], teamConfigSha: SHA2 }).success).toBe(true);
  });

  it('trường lạ, sha rút gọn, branch ngoài dạng `aidev/<user>/<seq>-<slug>` → lỗi', () => {
    expect(WorkspaceInfoSchema.safeParse({ ...info, extra: 1 }).success).toBe(false);
    expect(WorkspaceInfoSchema.safeParse({ ...info, baseSha: 'abc1234' }).success).toBe(false);
    for (const branch of ['main', 'aidev/mui/fix', 'aidev/Mui/1-x', 'feature/aidev/mui/1-x', 'aidev/mui/0-x']) {
      expect(WorkspaceInfoSchema.safeParse({ ...info, branch }).success, branch).toBe(false);
    }
    expect(WorkspaceInfoSchema.safeParse({ ...info, branch: 'aidev/mui/3-fix-login-2' }).success).toBe(true);
  });
});

describe('`sessions.workspace_pin_json`: base chốt lúc tạo session (F10 R1, T-10-08)', () => {
  const pin = {
    user: 'mui',
    baseSha: SHA,
    baseBranch: 'main',
    baseRef: 'origin/main',
    fetchedAt: 1_700_000_000_000,
    lfs: false,
    submodules: true,
    projectBase: true,
  };

  it('AC-10-15 (contract): base mặc định sau fetch, base local không có `fetchedAt`, fetch lỗi có `fetchStale: true`', () => {
    expect(WorkspacePinSchema.safeParse(pin).success).toBe(true);
    const { fetchedAt: _f, ...local } = pin;
    expect(WorkspacePinSchema.safeParse({ ...local, baseRef: 'main', projectBase: false }).success).toBe(true);
    expect(WorkspacePinSchema.safeParse({ ...pin, fetchStale: true, sparse: ['src/app'] }).success).toBe(true);
    // `fetchStale` chỉ có khi fetch lỗi (như `WorkspacePin` của tiền kiểm): `false` không ghi.
    expect(WorkspacePinSchema.safeParse({ ...pin, fetchStale: false }).success).toBe(false);
  });

  it('chưa có worktree: không nhận `path` / `branch` / `gitDir`; trường lạ, thiếu trường, sha rút gọn, namespace sai → lỗi', () => {
    for (const extra of [{ path: 'C:\\w' }, { branch: 'aidev/mui/1-x' }, { gitDir: 'C:\\g' }, { teamConfigSha: SHA2 }]) {
      expect(WorkspacePinSchema.safeParse({ ...pin, ...extra }).success, Object.keys(extra)[0]).toBe(false);
    }
    for (const k of ['user', 'baseSha', 'baseBranch', 'baseRef', 'lfs', 'submodules', 'projectBase'] as const) {
      const { [k]: _x, ...rest } = pin;
      expect(WorkspacePinSchema.safeParse(rest).success, k).toBe(false);
    }
    expect(WorkspacePinSchema.safeParse({ ...pin, baseSha: 'abc1234' }).success).toBe(false);
    for (const user of ['Mui', 'con', '', 'a'.repeat(21), '-mui']) {
      expect(WorkspacePinSchema.safeParse({ ...pin, user }).success, user).toBe(false);
    }
    expect(WorkspacePinSchema.safeParse({ ...pin, sparse: [] }).success).toBe(false);
    // R6e: chỉ nhận bản băm, không nhận địa chỉ (có thể kèm thông tin đăng nhập).
    expect(['a'.repeat(64), 'https://a:b@git.example.test/x.git'].map((originHash) => WorkspacePinSchema.safeParse({ ...pin, originHash }).success)).toEqual([true, false]);
  });

  it('cùng base với `workspace_json` khi tạo worktree: các trường chung khớp schema của `WorkspaceInfo`', () => {
    const p = WorkspacePinSchema.parse({ ...pin, fetchStale: true, sparse: ['src'] });
    const { user: _u, projectBase: _p, ...shared } = p;
    expect(WorkspaceInfoSchema.safeParse({ ...shared, path: info.path, branch: `aidev/${p.user}/1-x` }).success).toBe(true);
    expectTypeOf<WorkspacePin['fetchStale']>().toEqualTypeOf<true | undefined>();
  });
});

describe('namespace branch (F10 R1, R7)', () => {
  it('chỉ branch `aidev/<user>/…` của chính dev', () => {
    expect(ownBranchPrefix('mui')).toBe('aidev/mui/');
    expect(isOwnBranch('aidev/mui/12-sua-loi', 'mui')).toBe(true);
    expect(isOwnBranch('aidev/mui2/12-sua-loi', 'mui')).toBe(false);
    expect(isOwnBranch('aidev/hoa/12-sua-loi', 'mui')).toBe(false);
    for (const b of ['main', 'master', 'develop', 'aidev/mui', 'aidev/mui/', 'refs/heads/aidev/mui/1-x']) {
      expect(isOwnBranch(b, 'mui'), b).toBe(false);
    }
  });

  it('`WorkspaceErrorReason` có bốn lý do mới', () => {
    const reasons: WorkspaceErrorReason[] = ['non_fast_forward', 'namespace_violation', 'fetch_failed', 'base_not_ancestor'];
    expect(reasons).toHaveLength(4);
  });
});

describe('step `git.commit` / `git.pr` (F10 R4, R5, R6, §6)', () => {
  it('`with`: `git.commit` cần `message`; `git.pr` rỗng, strict', () => {
    expect(GitCommitWithSchema.safeParse({ message: '{{session.title}}' }).success).toBe(true);
    expect(GitCommitWithSchema.safeParse({}).success).toBe(false);
    expect(GitCommitWithSchema.safeParse({ message: 'x', sign: true }).success).toBe(false);
    expect(GitPrWithSchema.safeParse({}).success).toBe(true);
    expect(GitPrWithSchema.safeParse({ base: 'main' }).success).toBe(false);
  });

  it('output `git.commit`: không thay đổi → `sha: null`, `empty: true`', () => {
    expect(GitCommitOutputSchema.safeParse({ sha: SHA, empty: false }).success).toBe(true);
    expect(GitCommitOutputSchema.safeParse({ sha: null, empty: true }).success).toBe(true);
    expect(GitCommitOutputSchema.safeParse({ sha: null, empty: false }).success).toBe(false);
    expect(GitCommitOutputSchema.safeParse({ sha: SHA, empty: true }).success).toBe(false);
  });

  it('output `git.pr`: `pr` / `compare` có url, `local` không; base status tuỳ chọn', () => {
    const pr = { kind: 'pr', url: 'https://github.com/o/r/pull/7', pushedSha: SHA };
    expect(GitPrOutputSchema.safeParse(pr).success).toBe(true);
    expect(GitPrOutputSchema.safeParse({ ...pr, baseStatus: { aheadBy: 1, conflicts: ['a.ts'] } }).success).toBe(true);
    expect(GitPrOutputSchema.safeParse({ kind: 'compare', url: 'https://github.com/o/r/compare/main...x', pushedSha: SHA }).success).toBe(true);
    expect(GitPrOutputSchema.safeParse({ kind: 'local', pushedSha: SHA }).success).toBe(true);
    expect(GitPrOutputSchema.safeParse({ kind: 'local', url: 'https://x', pushedSha: SHA }).success).toBe(false);
    expect(GitPrOutputSchema.safeParse({ kind: 'pr', pushedSha: SHA }).success).toBe(false);
    expect(GitPrOutputSchema.safeParse({ ...pr, pushedSha: 'abc1234' }).success).toBe(false);
  });

  it('base status (R5b): `aheadBy` > 0; không xung đột thì danh sách rỗng', () => {
    expect(BaseStatusSchema.safeParse({ aheadBy: 3, conflicts: [] }).success).toBe(true);
    expect(BaseStatusSchema.safeParse({ aheadBy: 0, conflicts: [] }).success).toBe(false);
    // T-12-77: số file xung đột ngoài 500 file đầu; có thì phải là số dương.
    expect(BaseStatusSchema.safeParse({ aheadBy: 3, conflicts: ['a.ts'], omitted: 120 }).success).toBe(true);
    expect(BaseStatusSchema.safeParse({ aheadBy: 3, conflicts: ['a.ts'], omitted: 0 }).success).toBe(false);
  });
});

describe('payload event (F13 R1)', () => {
  it('`workspace_created`, `pushed`, `pr_created`, `base_conflict {aheadBy, files}`', () => {
    expect(WorkspaceCreatedPayloadSchema.safeParse({ ...pick(info), durationMs: 850 }).success).toBe(true);
    expect(WorkspaceCreatedPayloadSchema.safeParse({ ...info, durationMs: 850 }).success).toBe(false);
    expect(PushedPayloadSchema.safeParse({ branch: info.branch, sha: SHA, lfs: true }).success).toBe(true);
    expect(PushedPayloadSchema.safeParse({ branch: 'main', sha: SHA, lfs: false }).success).toBe(false);
    expect(PrCreatedPayloadSchema.safeParse({ kind: 'local', branch: info.branch, baseBranch: 'main' }).success).toBe(true);
    expect(BaseConflictPayloadSchema.safeParse({ aheadBy: 1, files: ['a.ts'] }).success).toBe(true);
    expect(BaseConflictPayloadSchema.safeParse({ aheadBy: 1, files: [] }).success).toBe(false);
  });
});

describe('`session.fork` (F10 R8, AC-10-08 một phần: contract)', () => {
  it('command `{sessionId, workflowId?}`, strict', () => {
    const s = ENGINE_COMMANDS['session.fork'].input;
    expect(s.safeParse({ sessionId: SID }).success).toBe(true);
    expect(s.safeParse({ sessionId: SID, workflowId: 'feature' }).success).toBe(true);
    expect(s.safeParse({ sessionId: SID, baseSha: SHA }).success).toBe(false);
  });

  it('F17 R23 (T-17-35): nhận yêu cầu, tham số, tiêu đề, budget, bản workflow; vắng thì không tự thêm giá trị nào', () => {
    const s = ENGINE_COMMANDS['session.fork'].input;
    const full = {
      sessionId: SID, request: 'Sửa theo review', params: { approvePlan: true }, title: 'Lần sửa 1', budget: { tokens: 500_000 },
      expectedWorkflow: { source: 'project', hash: 'a'.repeat(64) },
    };
    expect(s.parse(full)).toEqual(full);
    // Không có `params: {}` mặc định như `session.create`: engine phải phân biệt được "không đưa" với "đưa rỗng".
    expect(s.parse({ sessionId: SID })).toEqual({ sessionId: SID });
    expect(s.safeParse({ sessionId: SID, budget: {} }).success).toBe(false);
    expect(s.safeParse({ sessionId: SID, title: ' ' }).success).toBe(false);
  });
});

describe('port `GitWorkspacePort` (plan F10 §2)', () => {
  it('mở rộng `Workspace` của S6 bằng các thao tác F10', () => {
    const keys: (keyof GitWorkspacePort)[] = [
      'addWorktree', 'commitAll', 'pushChecked', 'cleanTree', 'headSha',
      'resolveBase', 'branchName', 'commit', 'baseStatus', 'createPr', 'removeWorktree', 'listRemoteBranches', 'deleteRemoteBranches',
    ];
    expect(new Set(keys).size).toBe(13);
  });

  it('R7: `createPr` nhận `user` (namespace của dev); `pushChecked` có `user` tuỳ chọn cho code S6', () => {
    expectTypeOf<Parameters<GitWorkspacePort['createPr']>[0]['user']>().toEqualTypeOf<string>();
    expectTypeOf<PushCheckedRequest['user']>().toEqualTypeOf<string | undefined>();
  });
});

function pick(i: typeof info) {
  return { path: i.path, branch: i.branch, baseSha: i.baseSha, baseBranch: i.baseBranch, baseRef: i.baseRef };
}
