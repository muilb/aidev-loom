// T-10-64 (F10 R22): dòng nào của PR gắn được nhận xét, với git thật.
import { expect, it } from 'vitest';
import { prDiffLines } from '../src/index.ts';
import { initRepo, makeKit, tmp, write } from './helpers.ts';

const lines = (n: number, change: Record<number, string> = {}) => `${Array.from({ length: n }, (_, i) => change[i + 1] ?? `dòng ${i + 1}`).join('\n')}\n`;

it('AC-10-57 (phần dòng): chỉ dòng PR đổi, không có dòng ngữ cảnh, dòng xoá hay dòng không đổi của file đổi tên', async () => {
  const { git } = makeKit();
  const repo = `${tmp()}/r`;
  await initRepo(git, repo, { 'sua.ts': lines(20), 'xoa dong.ts': lines(5), 'cu.ts': lines(30), 'cu2.ts': lines(40).replaceAll('dòng', 'hàng'), 'bo.ts': 'x\n', 'cuoi.ts': 'một' });
  const commit = async () => {
    await git.run(repo, ['add', '-A']);
    await git.run(repo, ['commit', '-q', '-m', 'c']);
    return git.out(repo, ['rev-parse', 'HEAD']);
  };
  const baseSha = await git.out(repo, ['rev-parse', 'HEAD']);
  await git.run(repo, ['mv', 'cu.ts', 'mới có dấu.ts']);
  await git.run(repo, ['mv', 'cu2.ts', 'moi2.ts']);
  await git.run(repo, ['rm', '-q', 'bo.ts']);
  // Dòng thêm trông như đầu file và đầu khối của bản vá.
  write(repo, {
    'sua.ts': lines(20, { 3: 'sửa', 10: 'a\n++ b/gia.ts\n@@ -1 +1 @@' }), 'xoa dong.ts': 'dòng 1\ndòng 2\ndòng 5\n', 'mới có dấu.ts': lines(30, { 7: 'sửa' }), 'moi.ts': lines(4), 'cuoi.ts': 'hai',
    'moi2.ts': lines(40, { 9: 'sửa' }).replaceAll('dòng', 'hàng'),
  });
  const headSha = await commit();
  // Cấu hình của người dùng không được đổi kết quả.
  for (const [k, v] of [['diff.noprefix', 'true'], ['diff.renames', 'false'], ['diff.renameLimit', '1'], ['diff.context', '9'], ['diff.external', 'khong-co']] as const) await git.run(repo, ['config', k, v]);
  expect(await prDiffLines(git, { repo, baseSha, headSha })).toEqual({ 'sua.ts': [[3, 3], [10, 12]], 'mới có dấu.ts': [[7, 7]], 'moi.ts': [[1, 4]], 'moi2.ts': [[9, 9]], 'cuoi.ts': [[1, 1]] });
  // Worktree đã dọn, commit không còn trong máy.
  expect(await prDiffLines(git, { repo, baseSha, headSha: 'b'.repeat(40) })).toBeNull();
  expect(await prDiffLines(git, { repo, baseSha: 'main', headSha })).toBeNull();
}, 60_000);
