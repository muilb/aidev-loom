// T-06-49: phạm vi đọc của một lượt = phần chung của hiện tại, lúc tạo session và ràng buộc nhóm trong snapshot (02 §7.3, INV-04).
import type { TeamConstraints } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { type ReadScopeInfo, sessionReadScope } from '../src/session/index.ts';

const open = (...readAllow: string[]): ReadScopeInfo => ({ readScope: 'unrestricted', readAllow });
const tree = (...readAllow: string[]): ReadScopeInfo => ({ readScope: 'worktree', readAllow });
const locked: TeamConstraints = { requires: null, restrict: { minReadScope: 'worktree' }, source: {}, teamConfigSha: null };
const run = (now: ReadScopeInfo, then: ReadScopeInfo | null, team: TeamConstraints | null = null) =>
  sessionReadScope({ readScope: () => Promise.resolve(now) }, { readScope: then, team }, 'P');

describe('kernel/session — sessionReadScope (T-06-49)', () => {
  it('INV-04, INV-13: chỉ siết được so với lúc tạo; readAllow thêm sau không có hiệu lực, bỏ đi thì mất ngay', async () => {
    expect(await run(open(), tree('D:/a'))).toEqual(tree());
    expect(await run(tree('D:/a', 'D:/b'), tree('D:/a'))).toEqual(tree('D:/a'));
    expect(await run(tree(), tree('D:/a'))).toEqual(tree());
    expect(await run(tree('D:/a'), open())).toEqual(tree('D:/a'));
    expect(await run(open(), open())).toEqual(open());
  });

  it('02 §12.1: ràng buộc nhóm ở base của chính session siết dù giá trị hiện tại không thấy; snapshot cũ → theo giá trị hiện tại', async () => {
    expect((await run(open(), open(), locked)).readScope).toBe('worktree');
    expect(await run(open(), null)).toEqual(open());
    expect((await run(open(), null, locked)).readScope).toBe('worktree');
  });

  it('INV-14: chưa nối hoặc đọc lỗi → chỉ worktree, không có readAllow', async () => {
    const errors: unknown[] = [];
    const snap = { readScope: open('D:/a'), team: null };
    expect(await sessionReadScope({}, snap, 'P')).toEqual(tree());
    expect(await sessionReadScope({ readScope: () => Promise.reject(new Error('git')), onError: (e) => errors.push(e) }, snap, 'P')).toEqual(tree());
    expect(errors).toHaveLength(1);
  });
});
