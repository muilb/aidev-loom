// T-10-52 (F10 R6e, AC-10-69): bản sạch của một commit cho lệnh tạo PR có nhận biến môi trường.
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { CleanCopyRemoteError, type GitClient, type OriginAddress, readOrigin, withCleanCopy } from '../src/index.ts';
import { gitDirOf, initRepo, makeKit, tmp, write } from './helpers.ts';

const ORIGIN = 'https://git.example.test/team/app.git';
let git: GitClient;
let repo: string;
let parent: string;
let sha: string;
beforeEach(async () => {
  ({ git } = makeKit());
  repo = tmp('bản sạch repo ');
  parent = path.join(tmp('bản sạch '), 'pr-command');
  sha = await initRepo(git, repo, { 'pr.mjs': 'gốc\n', 'tools/b.txt': 'b\n' });
});

const copy = <T>(fn: (dir: string) => Promise<T>, over: { sha?: string; signal?: AbortSignal; origin?: OriginAddress } = {}): Promise<T> =>
  withCleanCopy(git, { commonDir: gitDirOf(repo), sha, parent, branch: 'aidev/a/7-sửa', baseBranch: 'main', origin: { fetch: [ORIGIN], push: [ORIGIN] }, ...over }, fn);
/** File trong cây, bỏ `.git`. */
const files = (dir: string): string[] => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(dir, path.join(e.parentPath, e.name)).replaceAll('\\', '/')).filter((f) => !f.startsWith('.git/')).sort();

describe('bản sạch của một commit', () => {
  it('đúng nội dung của commit đó, không có phần sửa về sau hay file git bỏ qua; đủ `origin`, branch; xong thì xoá', async () => {
    write(repo, { 'pr.mjs': 'đã sửa\n', '.gitignore': '.env\n', '.env': 'x' });
    await git.run(repo, ['commit', '-qam', 'sửa']);
    const at = await copy(async (dir) => {
      expect(files(dir)).toEqual(['pr.mjs', 'tools/b.txt']);
      expect(fs.readFileSync(path.join(dir, 'pr.mjs'), 'utf8')).toBe('gốc\n');
      expect(await git.out(dir, ['rev-parse', 'HEAD', 'refs/remotes/origin/main'])).toBe(`${sha}\n${sha}`);
      expect(await git.out(dir, ['symbolic-ref', '--short', 'HEAD'])).toBe('aidev/a/7-sửa');
      expect(await git.out(dir, ['remote', 'get-url', 'origin'])).toBe(ORIGIN);
      return dir;
    });
    expect(fs.existsSync(at)).toBe(false);
    expect(fs.readdirSync(parent)).toEqual([]);
  });

  it('AC-10-71: chỉ có `origin`, đúng địa chỉ được giao cả nơi lấy về và nơi đẩy lên, dù repo đã có địa chỉ khác', async () => {
    await git.run(repo, ['remote', 'add', 'origin', 'https://khac.example.test/a.git']);
    await git.run(repo, ['remote', 'add', 'upstream', 'https://khac.example.test/b.git']);
    const origin = { fetch: [ORIGIN, 'https://git.example.test/guong.git'], push: ['git@git.example.test:team/app.git', ORIGIN] };
    await copy(async (dir) => {
      expect(await git.out(dir, ['remote'])).toBe('origin');
      expect(await readOrigin(git, dir)).toEqual(origin);
    }, { origin });
  });

  /** Cấu hình chung của máy: áp cho mọi lệnh git. */
  const machine = (...config: string[]): void => {
    const plain = git;
    const extra = config.flatMap((c) => ['-c', c]);
    git = { run: (cwd, args, opts) => plain.run(cwd, [...extra, ...args], opts), out: (cwd, args, opts) => plain.out(cwd, [...extra, ...args], opts) };
  };

  it.each([
    ['AC-10-71: đổi địa chỉ thành cái khác', 'url.https://khac.example.test/.insteadOf=https://git.example.test/'],
    ['AC-10-73: thêm remote có địa chỉ', 'remote.upstream.url=https://khac.example.test/b.git'],
    ['AC-10-73: thêm remote chỉ có nơi đẩy lên', 'remote.upstream.pushurl=https://khac.example.test/b.git'],
  ])('%s ở cấu hình chung của máy → không dựng được, không gọi lệnh', async (_name, config) => {
    machine(config);
    let called = false;
    await expect(copy(() => Promise.resolve((called = true)))).rejects.toBeInstanceOf(CleanCopyRemoteError);
    expect(called).toBe(false);
    expect(fs.readdirSync(parent)).toEqual([]);
  });

  it('AC-10-73: cấu hình chung chỉ có khoá khác của remote → vẫn dựng được', async () => {
    machine('remote.origin.prune=true', 'remote.upstream.fetch=+refs/pull/*/head:refs/remotes/upstream/pr/*', 'remote.pushDefault=origin');
    expect(await copy((dir) => readOrigin(git, dir))).toEqual({ fetch: [ORIGIN], push: [ORIGIN] });
  });

  it('không mang theo hook và cấu hình của repo', async () => {
    write(repo, { '.git/hooks/reference-transaction': '#!/bin/sh\nexit 1\n' });
    await git.run(repo, ['config', 'core.sshCommand', 'khac']);
    await copy(async (dir) => {
      expect(fs.existsSync(path.join(dir, '.git', 'hooks'))).toBe(false);
      expect((await git.run(dir, ['config', '--local', '--get', 'core.sshCommand'], { okCodes: [1] })).stdout).toBe('');
    });
  });

  it('object trong kho gốc bị đổi nội dung → không dựng được, không gọi lệnh, không để lại gì', async () => {
    const good = await git.out(repo, ['rev-parse', `${sha}:pr.mjs`]);
    write(repo, { 'khac.txt': 'bị tráo\n' });
    const other = await git.out(repo, ['hash-object', '-w', 'khac.txt']);
    const at = (oid: string): string => path.join(gitDirOf(repo), 'objects', oid.slice(0, 2), oid.slice(2));
    fs.chmodSync(at(good), 0o600);
    fs.writeFileSync(at(good), fs.readFileSync(at(other)));
    let called = false;
    await expect(copy(() => Promise.resolve((called = true)))).rejects.toThrow();
    expect(called).toBe(false);
    expect(fs.readdirSync(parent)).toEqual([]);
  });

  it('`git replace` trong kho gốc không đổi được nội dung', async () => {
    write(repo, { 'pr.mjs': 'đã sửa\n' });
    await git.run(repo, ['commit', '-qam', 'sửa']);
    await git.run(repo, ['replace', sha, await git.out(repo, ['rev-parse', 'HEAD'])]);
    expect(await copy((dir) => Promise.resolve(fs.readFileSync(path.join(dir, 'pr.mjs'), 'utf8')))).toBe('gốc\n');
  });

  it('lệnh lỗi vẫn xoá; dọn đồ sót của lần trước, không đụng bản đang dùng và thư mục khác', async () => {
    write(parent, { 'pr-sot/a.txt': 'x', 'khac/a.txt': 'x' });
    await copy(async (first) => {
      await expect(copy(() => Promise.reject(new Error('hỏng')))).rejects.toThrow('hỏng');
      expect(fs.readdirSync(parent).sort()).toEqual(['khac', path.basename(first)].sort());
      expect(files(first)).toEqual(['pr.mjs', 'tools/b.txt']);
    });
    expect(fs.readdirSync(parent)).toEqual(['khac']);
  });

  it('commit không có trong kho, hoặc bị dừng → ném lỗi', async () => {
    await expect(copy(() => Promise.resolve(1), { sha: 'a'.repeat(40) })).rejects.toThrow();
    await expect(copy(() => Promise.resolve(1), { signal: AbortSignal.abort() })).rejects.toThrow();
    expect(fs.readdirSync(parent)).toEqual([]);
  });
});
