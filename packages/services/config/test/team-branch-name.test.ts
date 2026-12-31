// Ràng buộc nhóm với tên branch base sai (review #261). Quy tắc tên nằm ở `service-config-trust`.
import { describe, expect, it } from 'vitest';
import { type ConfigGitPort, InvalidBranchNameError, readTeamConstraints, teamRef } from '../src/index.ts';

const META = { remote: 'https://example.invalid/r.git', lastFetchAt: 1 };

describe('service-config — ràng buộc nhóm khi tên branch base sai (review #261)', () => {
  it('teamRef ném lỗi với tên sai, không ghép biểu thức git vào ref', () => {
    for (const name of ['main~1', 'main^', 'main@{1}', 'a..b', '-x']) expect(() => teamRef({ ...META, baseBranch: name })).toThrow(InvalidBranchNameError);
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
