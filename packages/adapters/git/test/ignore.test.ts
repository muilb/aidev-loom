import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkIgnored } from '../src/index.ts';
import { initRepo, makeKit, tmp, write } from './helpers.ts';

describe('adapters/git — checkIgnored cho gợi ý @ file (F04 R4, T-04-24)', () => {
  it('F04 R4: .gitignore lồng nhau, đường dẫn có dấu cách / Unicode; file đã track không bị coi là ignore', async () => {
    const { git } = makeKit();
    const root = path.join(tmp(), 'repo bỏ qua');
    await initRepo(git, root, {
      '.gitignore': 'dist/\n*.log\n',
      'src/.gitignore': 'tạm thời/\n',
      'src/a.ts': 'x\n',
      'keep.log': 'đã track trước khi ignore\n',
    });
    // `add -A` của initRepo bỏ qua keep.log (đã bị *.log) → ép track để kiểm "đã track thì không bị coi là ignore".
    await git.run(root, ['add', '-f', 'keep.log']);
    await git.run(root, ['commit', '-q', '-m', 'track keep.log']);
    write(root, { 'dist/out.js': '', 'src/tạm thời/b.ts': '', 'nhật ký lỗi.log': '', 'src/c d.ts': '' });
    const ask = ['dist/out.js', 'src/tạm thời/b.ts', 'nhật ký lỗi.log', 'src/c d.ts', 'src/a.ts', 'keep.log', 'không có.ts'];
    expect(await checkIgnored(git, root, ask)).toEqual(new Set(['dist/out.js', 'src/tạm thời/b.ts', 'nhật ký lỗi.log']));
  }, 60_000);

  it('F04 R4: không file nào bị ignore (git exit 1) → tập rỗng, không lỗi; danh sách rỗng → không chạy git', async () => {
    const { git } = makeKit();
    const root = path.join(tmp(), 'repo sạch');
    await initRepo(git, root, { '.gitignore': '*.tmp\n', 'a.ts': '' });
    expect(await checkIgnored(git, root, ['a.ts', 'src/b c.ts', '-x'])).toEqual(new Set());
    expect(await checkIgnored(git, root, [])).toEqual(new Set());
    expect(await checkIgnored(git, root, ['-n.tmp'])).toEqual(new Set(['-n.tmp']));
  }, 60_000);
});
