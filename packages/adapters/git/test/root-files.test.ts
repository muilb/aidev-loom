// T-08-25: file ở gốc repo tại commit cấu hình, để đề xuất `checks.yaml` (F08 R13, AC-08-13).
import path from 'node:path';
import { expect, it } from 'vitest';
import { RepoObjectError, rootFilesAt } from '../src/index.ts';
import { initRepo, makeKit, tmp, write } from './helpers.ts';

async function setup() {
  const { git } = makeKit();
  const repo = path.join(tmp(), 'repo có dấu');
  const sha = await initRepo(git, repo, { 'package.json': '{}', 'Ứng dụng.sln': '', 'src/pom.xml': '', 'gradlew.bat': '' });
  return { git, repo, sha };
}

it('AC-08-13: chỉ trả file ở gốc của commit; file sửa, thêm trong thư mục mà chưa commit không đổi kết quả', async () => {
  const { git, repo, sha } = await setup();
  write(repo, { 'go.mod': 'module x\n' });
  await git.run(repo, ['rm', '-q', '--cached', 'package.json']);
  expect((await rootFilesAt(git, repo, sha)).sort()).toEqual(['gradlew.bat', 'package.json', 'Ứng dụng.sln']);
});

it('symlink và submodule ở gốc không tính là file', async () => {
  const { git, repo, sha } = await setup();
  const blob = await git.out(repo, ['rev-parse', `${sha}:package.json`]);
  await git.run(repo, ['update-index', '--add', '--cacheinfo', `120000,${blob},pom.xml`, '--cacheinfo', `160000,${sha},go.mod`]);
  await git.run(repo, ['commit', '-q', '-m', 'liên kết']);
  const files = await rootFilesAt(git, repo, await git.out(repo, ['rev-parse', 'HEAD']));
  expect(files).toContain('package.json');
  expect(files.filter((f) => f === 'pom.xml' || f === 'go.mod')).toEqual([]);
});

it('commit không có trong kho, hay sha viết tắt → ném, không coi là repo trống', async () => {
  const { git, repo, sha } = await setup();
  await expect(rootFilesAt(git, repo, 'a'.repeat(40))).rejects.toBeInstanceOf(RepoObjectError);
  await expect(rootFilesAt(git, repo, sha.slice(0, 8))).rejects.toThrow();
});
