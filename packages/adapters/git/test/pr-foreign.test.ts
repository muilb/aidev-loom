// T-10-35 (F10 R8b): commit trên PR mà app không đẩy.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readForeignCommits } from '../src/index.ts';
import { isFlaggedFile } from '../src/pr-foreign.ts';
import { makeKit, tmp, write } from './helpers.ts';

function repoKit() {
  const repo = path.join(tmp(), 'repo');
  fs.mkdirSync(repo);
  const run = (args: string[], name = 'An', email = 'an@example.invalid') => execFileSync('git', args, {
    cwd: repo, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: 'GitHub', GIT_COMMITTER_EMAIL: 'x@example.invalid' },
  }).toString().trim();
  run(['init', '-q', '-b', 'main']);
  const commit = (files: Record<string, string>, name?: string, email?: string) => {
    write(repo, files);
    run(['add', '-A']);
    run(['commit', '-q', '-m', 'c'], name, email);
    return run(['rev-parse', 'HEAD']);
  };
  const setBase = (sha: string) => run(['update-ref', 'refs/remotes/origin/main', sha]);
  setBase(commit({ 'a.txt': '0' }));
  run(['checkout', '-q', '-b', 'pr']);
  const pushed = commit({ 'src/a.ts': '1' });
  const { git } = makeKit();
  return { repo, run, commit, setBase, pushed, read: (headSha: string, pushedSha = pushed) => readForeignCommits(git, { repo, headSha, pushedSha, baseBranch: 'main' }) };
}

describe('adapters/git — readForeignCommits (T-10-35)', () => {
  it('AC-10-43: người review thêm commit → số commit, người viết không lặp, nhãn bot; vẫn nối tiếp được', async () => {
    const k = repoKit();
    expect(await k.read(k.pushed)).toEqual({ newPrReason: null, foreign: null });
    k.commit({ 'src/a.ts': '2' }, 'Bình');
    k.commit({ 'src/a.ts': '3' }, 'Bình');
    const head = k.commit({ 'src/b.ts': '1' }, 'sua-tu-dong[bot]', '1+sua-tu-dong[bot]@users.noreply.github.com');
    expect(await k.read(head)).toEqual({
      newPrReason: null,
      foreign: {
        count: 3, authors: expect.arrayContaining([{ name: 'Bình', bot: false }, { name: 'sua-tu-dong[bot]', bot: true }]),
        files: [{ path: 'src/a.ts', flagged: false }, { path: 'src/b.ts', flagged: false }], moreFiles: 0,
      },
    });
    expect((await k.read(head)).foreign?.authors).toHaveLength(2);
  }, 60_000);

  it('AC-10-44: đổi package.json và src/a.ts → liệt kê cả hai, đánh dấu package.json; chạm .aidev/ → phải mở PR mới', async () => {
    const k = repoKit();
    const head = k.commit({ 'package.json': '{}', 'src/a.ts': '2' });
    expect(await k.read(head)).toMatchObject({ newPrReason: null, foreign: { files: [{ path: 'package.json', flagged: true }, { path: 'src/a.ts', flagged: false }] } });
    const touched = k.commit({ '.aidev/roles.yaml': 'x' });
    // Commit sau trả file về như cũ vẫn tính: commit đó có trong lịch sử của session.
    k.run(['rm', '-q', '.aidev/roles.yaml']);
    const undone = k.commit({ 'c.txt': '1' });
    for (const sha of [touched, undone]) expect(await k.read(sha)).toMatchObject({ newPrReason: 'pr_config_changed', foreign: { count: sha === touched ? 2 : 3 } });
  }, 60_000);

  it('AC-10-44: "Update branch" khi base có commit mới, trong đó có đổi .aidev/ → chỉ tính 1 commit gộp, không kéo file của base', async () => {
    const k = repoKit();
    k.run(['checkout', '-q', 'main']);
    k.commit({ 'base.txt': '1' });
    k.setBase(k.commit({ '.aidev/project.yaml': 'schema: aidev/project@1\n' }));
    k.run(['checkout', '-q', 'pr']);
    k.run(['merge', '-q', '--no-ff', '-m', 'Merge main', 'main']);
    const merged = k.run(['rev-parse', 'HEAD']);
    expect(await k.read(merged)).toMatchObject({ newPrReason: null, foreign: { count: 1, files: [], moreFiles: 0 } });
    // Sửa thêm ngay trong commit gộp thì có tính.
    write(k.repo, { '.aidev/project.yaml': 'khác\n' });
    k.run(['commit', '-q', '-a', '--amend', '--no-edit']);
    expect(await k.read(k.run(['rev-parse', 'HEAD']))).toMatchObject({ newPrReason: 'pr_config_changed', foreign: { files: [{ path: '.aidev/project.yaml' }] } });
  }, 60_000);

  it('lịch sử bị viết lại, hoặc kho chưa có commit cuối → đúng lý do', async () => {
    const k = repoKit();
    k.run(['checkout', '-q', '-B', 'pr', 'main']);
    expect(await k.read(k.commit({ 'src/a.ts': 'viết lại' }))).toEqual({ newPrReason: 'pr_history_rewritten', foreign: null });
    expect(await k.read('b'.repeat(40))).toEqual({ newPrReason: 'pr_commit_missing', foreign: null });
  }, 60_000);

  it('quá 300 file → ghi số còn lại, file đánh dấu luôn có', async () => {
    const k = repoKit();
    const files = Object.fromEntries(Array.from({ length: 320 }, (_, i) => [`src/f${String(i).padStart(3, '0')}.ts`, 'x']));
    const { foreign } = await k.read(k.commit({ ...files, 'z/chay.sh': 'x' }));
    expect([foreign?.files.length, foreign?.moreFiles, foreign?.files.at(-1)]).toEqual([300, 21, { path: 'z/chay.sh', flagged: true }]);
  }, 60_000);

  it('file phải xem kỹ: khai báo gói, file cấu hình viết bằng code, script, .github/, .husky/', () => {
    for (const p of ['package.json', 'apps/a/package.json', 'composer.json', 'pnpm-lock.yaml', '.npmrc', 'x/Run.CMD', 'a.bat', 'a.ps1', 'a.sh', '.github/workflows/ci.yml', 'src/App.csproj', 'vite.config.ts', 'apps/a/eslint.config.mjs', 'a.config.js', 'a.config.cjs', '.husky/pre-commit', 'apps/a/.husky/pre-push']) expect(isFlaggedFile(p), p).toBe(true);
    for (const p of ['src/a.ts', 'docs/package.json.md', 'my-package.json', 'a.shx', 'x/.github/a', 'src/config.ts', 'a.config.json', 'husky/a']) expect(isFlaggedFile(p), p).toBe(false);
  });
});
