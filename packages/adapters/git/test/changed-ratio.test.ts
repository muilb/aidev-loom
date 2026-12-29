// T-15-24 (F15 R42): cây tạm và glob đi cây. So với `git diff` / `git grep` trên lịch sử ngẫu nhiên ở
// `engine-host/test/memory-verify.test.ts`.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { changedRatios, type GitClient, isPlainGlob } from '../src/index.ts';
import type { Item } from '../src/glob-walk.ts';
import { countAll } from '../src/scratch-trees.ts';
import { makeKit, tmp, write } from './helpers.ts';

let git: GitClient;
let root: string;
beforeAll(async () => {
  ({ git } = makeKit());
  root = tmp();
  await git.run(root, ['init', '-q', '-b', 'main']);
});

const blob = async (body: string): Promise<{ mode: string; oid: string }> => ({ mode: '100644', oid: (await git.run(root, ['hash-object', '-w', '--stdin'], { stdin: body })).stdout.trim() });

describe('adapters/git — đếm dòng chung cho nhiều phiên bản (T-15-24)', () => {
  it('nhiều bản cũ của một file, và `x` lúc là file lúc là thư mục, theo thứ tự nào cũng đếm đúng từng bản', async () => {
    const [one, two, three] = [await blob('1\n'), await blob('1\n2\n'), await blob('1\n2\n3\n')];
    const items: Item[] = [
      { path: 'x/y', before: three, after: one },
      { path: 'x', before: two, after: null },
      { path: 'x/y', before: two, after: one },
      { path: 'x', before: one, after: null },
      { path: 'x/y', before: null, after: one },
    ];
    for (const list of [items, items.toReversed()]) {
      const count = await countAll(git, root, 40, list, list.filter((i) => i.before !== null));
      expect(items.map((i) => count.changed(i))).toEqual([2, 2, 1, 1, 1]);
      expect(items.map((i) => count.lines(i))).toEqual([3, 2, 2, 1, 0]);
    }
  });

  it('kho không có object cần so → ném, không trả số thiếu', async () => {
    const lost = { mode: '100644', oid: 'a'.repeat(40) };
    await expect(countAll(git, root, 40, [{ path: 'x', before: lost, after: null }], [])).rejects.toThrow();
    await expect(changedRatios(git, root, 'b'.repeat(40), [])).rejects.toThrow();
    await expect(changedRatios(git, root, 'main', [])).rejects.toThrow('sha đầy đủ');
  });

  it('không có gì đổi trong phạm vi glob thì không dựng cây tạm, không gọi `git diff-tree` / `git grep`', async () => {
    write(root, { 'a/1.txt': 'x\n', 'b/1.txt': 'x\n' });
    const save = async (): Promise<string> => {
      await git.run(root, ['add', '-A']);
      await git.run(root, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'c']);
      return git.out(root, ['rev-parse', 'HEAD']);
    };
    const from = await save();
    fs.writeFileSync(path.join(root, 'b/1.txt'), 'y\n');
    const to = await save();
    const seen: string[] = [];
    const spy: GitClient = { ...git, run: (cwd, args, o) => (seen.push(args[0] ?? ''), git.run(cwd, args, o)) };
    expect(await changedRatios(spy, root, to, [{ from, globs: ['a/**'] }, { from: to, globs: ['**'] }])).toEqual([0, 0]);
    expect(new Set(seen)).toEqual(new Set(['cat-file']));
    expect(await changedRatios(spy, root, to, [{ from, globs: ['a/**'] }, { from, globs: ['b'] }, { from, globs: ['**'] }])).toEqual([0, 1, 0.5]);
  });

  it('glob mà git hiểu theo cách riêng không đi đường chung', () => {
    expect(['src/**', '**', './src/a.ts', 'src/[id]/*.ts', 'a?/b', '**/x/**'].every(isPlainGlob)).toBe(true);
    expect(['a**', '**a/b', '***', 'a//b', 'a/', '../a', 'a/./b', 'a\\b', 'C:/a', ''].some(isPlainGlob)).toBe(false);
  });
});
