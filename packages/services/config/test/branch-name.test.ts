// Tên branch base (review #261): tên như `main~1`, `main^`, `main@{1}` là biểu thức git, đọc ra commit khác (commit cha
// có thể chưa có ràng buộc nhóm) → không nhận làm base, không ghép vào ref.
import { describe, expect, it } from 'vitest';
import {
  type ConfigGitPort, InvalidBranchNameError, assertBranchName, configRef, isBranchName, readTeamConstraints, remoteRef, teamRef,
} from '../src/index.ts';

/** Không hợp lệ theo `git check-ref-format --branch` (đối chiếu git 2.43), cộng `@` / `@{-1}` (chặt hơn git). */
const INVALID = [
  'main~1', 'main~', 'main^', 'main^1', 'main^{tree}', 'main@{1}', 'main@{u}', '@{-1}', '@{u}', '@', 'HEAD', 'a..b', '..', '.', '-x',
  '--upload-pack=x', '-', '', '.a', 'a/.b', 'a.lock', 'a/b.lock/c', 'a/', '/a', 'a//b', 'a.', 'a/.', 'a b', 'a:b', 'a?b', 'a*b',
  'a[b', 'a\\b', 'a\tb', 'ma\u007fin', 'a\u0000b',
];
const VALID = ['main', 'feature/x', 'release-1.2', 'v1.0', 'a@b', 'a@', 'đổi/tên', 'origin/main', 'HEAD/x', 'x/HEAD', 'a.lock.b', 'refs/heads/x', 'foo.bar'];

const META = { remote: 'https://example.invalid/r.git', lastFetchAt: 1 };

describe('service-config — tên branch base (review #261)', () => {
  it('isBranchName: cùng quy tắc git check-ref-format --branch (~, ^, @{…}, .., bắt đầu bằng -, .lock, ký tự điều khiển)', () => {
    for (const name of INVALID) expect([name, isBranchName(name)]).toEqual([name, false]);
    for (const name of VALID) expect([name, isBranchName(name)]).toEqual([name, true]);
    expect(() => assertBranchName('main~1')).toThrow(InvalidBranchNameError);
    expect(() => assertBranchName('main')).not.toThrow();
  });

  it('remoteRef / configRef / teamRef ném lỗi với tên sai, không ghép biểu thức git vào ref', () => {
    for (const name of ['main~1', 'main^', 'main@{1}', 'a..b', '-x']) {
      expect(() => remoteRef(name)).toThrow(InvalidBranchNameError);
      expect(() => configRef({ ...META, baseBranch: name })).toThrow(InvalidBranchNameError);
      expect(() => configRef({ ...META, lastFetchAt: null, baseBranch: name })).toThrow(InvalidBranchNameError);
      expect(() => teamRef({ ...META, baseBranch: name })).toThrow(InvalidBranchNameError);
    }
    expect(remoteRef('HEAD')).toBe('refs/remotes/origin/HEAD');
    expect(remoteRef('feature/x')).toBe('refs/remotes/origin/feature/x');
    expect(configRef({ ...META, lastFetchAt: null, baseBranch: 'main' })).toBe('refs/heads/main');
  });

  it('readTeamConstraints với base sai → lỗi, không đọc ref nào (nơi gọi coi như không đọc được: không cho nới)', async () => {
    const reads: string[] = [];
    const git: ConfigGitPort = {
      read: async () => null,
      lastCommit: async () => null,
      teamConfigDiffers: async () => false,
      uncommitted: async () => [],
      async readDoc(_root, ref) {
        reads.push(ref);
        return null;
      },
    };
    await expect(readTeamConstraints(git, { path: '/r', ...META, baseBranch: 'main~1' })).rejects.toThrow(InvalidBranchNameError);
    expect(reads).toEqual([]);
  });
});
