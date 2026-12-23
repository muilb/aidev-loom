// T-06-49: phạm vi đọc của một lượt = phần chung của hiện tại, lúc tạo session và ràng buộc nhóm trong snapshot (02 §7.3, INV-04).
import type { TeamConstraints } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { type ReadScopeInfo, runsUnscoped, scopeRefusal, sessionReadScope, teamReadScope } from '../src/session/index.ts';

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

describe('kernel/session — provider không ép được phạm vi đọc (T-06-32)', () => {
  const allow = (...readAllow: string[]): ReadScopeInfo => ({ ...tree(...readAllow), allowUnscoped: true });
  const manifest = (readScope: unknown) => ({ id: 'codex', capabilities: { readScope } }) as Parameters<typeof scopeRefusal>[1];
  const forbid: TeamConstraints = { requires: null, restrict: { allowUnscopedProviders: false }, source: {}, teamConfigSha: null };

  it('AC-06-18, INV-13: worktree chưa bật cờ → từ chối kèm cách bật; bật → chạy, cần nhãn; provider ép được / unrestricted → không cần nhãn', () => {
    const none = manifest('none');
    expect(scopeRefusal(tree(), none)).toMatch(/^codex không ép được phạm vi đọc.*Projects › Bảo mật/);
    expect(scopeRefusal(allow(), none)).toBeNull();
    expect([runsUnscoped(allow(), none), runsUnscoped(tree(), none), runsUnscoped({ ...open(), allowUnscoped: true }, none)]).toEqual([true, false, false]);
    expect(scopeRefusal(open(), none)).toBeNull();
    expect([scopeRefusal(tree(), manifest('enforced')), runsUnscoped(allow(), manifest('enforced'))]).toEqual([null, false]);
  });

  it('INV-14: thiếu thông tin (manifest không khai, giá trị cờ hay phạm vi lạ) → từ chối', () => {
    for (const m of [undefined, null, 'mot-phan']) expect(scopeRefusal(tree(), manifest(m)), String(m)).not.toBeNull();
    expect(scopeRefusal({ ...tree(), allowUnscoped: 'true' as never }, manifest('none'))).not.toBeNull();
    expect(scopeRefusal({ readScope: undefined as never }, manifest('none'))).not.toBeNull();
  });

  it('INV-04, 02 §7.3: session cần cả lúc tạo và hiện tại cho phép; tắt cờ hay siết thì mất, bật sau không có hiệu lực', async () => {
    expect(await run(allow('D:/a'), allow('D:/a'))).toEqual(allow('D:/a'));
    expect(await run(tree(), allow())).toEqual(tree());
    expect(await run(allow(), tree())).toEqual(tree());
    expect(await run(open(), allow())).toEqual(allow());
    expect(await run(allow(), open())).toEqual(allow());
    expect(await run(tree(), open())).toEqual(tree());
    // Snapshot cũ: không biết lúc tạo cho gì → không mở.
    expect(await run(allow(), null)).toEqual(tree());
  });

  it('02 §12.1: nhóm cấm ở base của session → không, dù project đã bật; min_read_scope vẫn giữ cờ đã bật', async () => {
    expect(await run(allow(), allow(), forbid)).toEqual(tree());
    expect(await run({ ...open(), allowUnscoped: true }, open(), locked)).toEqual(tree());
    expect(await run({ ...open(), allowUnscoped: true }, { ...open(), allowUnscoped: true }, locked)).toEqual(allow());
    expect(teamReadScope({ ...open('D:/a'), allowUnscoped: true }, { minReadScope: 'worktree', allowUnscopedProviders: false })).toEqual(tree('D:/a'));
    expect(teamReadScope(allow(), {})).toEqual(allow());
  });
});
