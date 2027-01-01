import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createGitClient, listPathsAt, pathOidAt, readLinkedFileAt, readPathsAt, readTreeFiles, treeChanges, type TreeFiles } from '../src/index.ts';
import { initRepo, makeKit, tmp, write } from './helpers.ts';

const LIMITS = { maxFiles: 100, maxBytes: 1024 * 1024 };
const DIRS = ['.claude/commands', '.claude/skills', 'CLAUDE.md'];
const files = (t: TreeFiles) => ('files' in t ? t.files : []);
const raw = (repo: string, args: string[], input?: string) =>
  execFileSync('git', args, { cwd: repo, ...(input === undefined ? {} : { input }), stdio: ['pipe', 'pipe', 'pipe'] }).toString().trim();

describe('adapters/git — readTreeFiles (T-06-26, F06 R2b)', () => {
  it('đọc đúng từng byte ở commit chỉ định, kể cả file nhị phân và rỗng; không đọc working tree, không áp thuộc tính git', async () => {
    const { git } = makeKit();
    const repo = path.join(tmp(), 'repo');
    const bin = Buffer.from(Array.from({ length: 1024 }, (_, i) => (i * 7) % 256));
    fs.mkdirSync(path.join(repo, '.claude/skills/ảnh'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.claude/skills/ảnh/logo.bin'), bin);
    const sha = await initRepo(git, repo, {
      '.claude/commands/a.md': 'dòng 1\ndòng 2', '.claude/commands/rong.md': '', 'CLAUDE.md': '# $Id$\n', '.claude/settings.json': '{}', 'src/x.ts': 'x',
      '.gitattributes': '*.md ident eol=crlf\n.claude/skills/** export-ignore\n',
    });
    write(repo, { '.claude/commands/a.md': 'đã sửa', '.claude/commands/moi.md': 'mới' });
    const got = files(await readTreeFiles(git, repo, sha, DIRS, LIMITS)).map((f) => [f.path, Buffer.from(f.data).toString('hex')]);
    const hex = (b: string | Buffer) => Buffer.from(b as string).toString('hex');
    expect(got).toEqual([
      ['.claude/commands/a.md', hex('dòng 1\ndòng 2')], ['.claude/commands/rong.md', ''], ['.claude/skills/ảnh/logo.bin', hex(bin)], ['CLAUDE.md', hex('# $Id$\n')],
    ]);
    expect(await readTreeFiles(git, repo, sha, ['khong-co'], LIMITS)).toEqual({ files: [], skipped: [] });
    await expect(readTreeFiles(git, repo, 'HEAD', DIRS, LIMITS)).rejects.toMatchObject({ code: 'workspace_error' });
  }, 60_000);

  it('symlink và submodule không được theo, chỉ báo trong skipped; `.claude/skills` là symlink cũng vậy', async () => {
    const { git } = makeKit();
    const repo = path.join(tmp(), 'repo');
    const base = await initRepo(git, repo, { '.claude/commands/a.md': 'a', 'bi-mat.txt': 'bí mật' });
    const link = raw(repo, ['hash-object', '-w', '--stdin'], '../../bi-mat.txt');
    raw(repo, ['update-index', '--add', '--cacheinfo', `120000,${link},.claude/commands/link.md`]);
    raw(repo, ['update-index', '--add', '--cacheinfo', `120000,${link},.claude/skills`]);
    raw(repo, ['update-index', '--add', '--cacheinfo', `160000,${base},.claude/commands/sub`]);
    await git.run(repo, ['commit', '-q', '-m', 'link']);
    const t = await readTreeFiles(git, repo, raw(repo, ['rev-parse', 'HEAD']), DIRS, LIMITS);
    expect(files(t).map((f) => f.path)).toEqual(['.claude/commands/a.md']);
    expect('skipped' in t && t.skipped).toEqual([
      { path: '.claude/commands/link.md', kind: 'symlink' }, { path: '.claude/commands/sub', kind: 'submodule' }, { path: '.claude/skills', kind: 'symlink' },
    ]);
  }, 60_000);

  it('T-07-32: readLinkedFileAt chỉ theo một bước tới file thường trong repo, đọc ở commit; đích khác → null', async () => {
    const { git } = makeKit();
    const repo = path.join(tmp(), 'repo');
    await initRepo(git, repo, { 'AGENTS.md': 'chung', 'docs/a.md': 'trong docs' });
    const links = { 'ok.md': 'AGENTS.md', 'docs/len.md': '../AGENTS.md', 'canh.md': './docs/a.md', 'ngoai.md': '../AGENTS.md', 'goc.md': '/etc/hosts', 'win.md': 'docs\\a.md', 'o-dia.md': 'C:/a.md', 'noi.md': 'ok.md', 'thu-muc.md': 'docs', 'vang.md': 'khong-co.md', 'dai.md': 'a/'.repeat(3000) };
    for (const [name, to] of Object.entries(links)) raw(repo, ['update-index', '--add', '--cacheinfo', `120000,${raw(repo, ['hash-object', '-w', '--stdin'], to)},${name}`]);
    await git.run(repo, ['commit', '-q', '-m', 'link']);
    const sha = raw(repo, ['rev-parse', 'HEAD']);
    write(repo, { 'AGENTS.md': 'đang sửa' });
    const read = async (name: string, max = 100) => {
      const f = await readLinkedFileAt(git, repo, sha, name, max);
      return f && [f.path, Buffer.from(f.data).toString('utf8')];
    };
    expect([await read('ok.md'), await read('docs/len.md'), await read('canh.md')]).toEqual([['AGENTS.md', 'chung'], ['AGENTS.md', 'chung'], ['docs/a.md', 'trong docs']]);
    for (const name of ['ngoai.md', 'goc.md', 'win.md', 'o-dia.md', 'noi.md', 'thu-muc.md', 'vang.md', 'dai.md', 'AGENTS.md']) expect(await read(name), name).toBeNull();
    expect(await read('ok.md', 4)).toBeNull();
  }, 60_000);

  it('vượt trần số file hoặc tổng byte → tooLarge kèm số đo, không trả một phần; đúng bằng trần → đọc được', async () => {
    const { git } = makeKit();
    const repo = path.join(tmp(), 'repo');
    const sha = await initRepo(git, repo, { '.claude/commands/a.md': 'aaaa', '.claude/commands/b.md': 'bb' });
    const read = (maxFiles: number, maxBytes: number) => readTreeFiles(git, repo, sha, DIRS, { maxFiles, maxBytes });
    expect(files(await read(2, 6))).toHaveLength(2);
    expect(await read(1, 6)).toEqual({ tooLarge: { files: 2, bytes: 6 } });
    expect(await read(2, 5)).toEqual({ tooLarge: { files: 2, bytes: 6 } });
  }, 60_000);

  it('T-15-03: `only` và `maxFileBytes` lọc trước khi tính trần; file quá lớn báo trong skipped, đúng bằng trần thì đọc', async () => {
    const { git } = makeKit();
    const repo = path.join(tmp(), 'repo');
    const sha = await initRepo(git, repo, { '.claude/commands/a.md': 'aaaa', '.claude/commands/b.md': 'bbbbb', '.claude/commands/c.bin': 'cccccccc' });
    const t = await readTreeFiles(git, repo, sha, DIRS, { maxFiles: 1, maxBytes: 4, maxFileBytes: 4, only: (p) => p.endsWith('.md') });
    expect(t).toMatchObject({ files: [{ path: '.claude/commands/a.md' }], skipped: [{ path: '.claude/commands/b.md', kind: 'too_large' }] });
  }, 60_000);

  it('T-15-03: pathOidAt trả oid của thư mục / file ở commit, không có → null, commit không đọc được → ném', async () => {
    const { git } = makeKit();
    const repo = path.join(tmp(), 'repo');
    const sha = await initRepo(git, repo, { 'thư mục/a.md': 'a' });
    expect(await pathOidAt(git, path.join(repo, 'thư mục'), sha, 'thư mục')).toBe(raw(repo, ['rev-parse', `${sha}:thư mục`]));
    expect(await pathOidAt(git, repo, sha, 'thư mục/a.md')).toBe(raw(repo, ['rev-parse', `${sha}:thư mục/a.md`]));
    expect(await pathOidAt(git, repo, sha, 'khong-co')).toBeNull();
    await expect(pathOidAt(git, repo, '0'.repeat(40), 'thư mục')).rejects.toThrow();
    await expect(pathOidAt(git, repo, 'HEAD', 'thư mục')).rejects.toMatchObject({ code: 'workspace_error' });
  }, 60_000);

  it('byte bị biến đổi trên đường đọc (runner bỏ qua stdoutEncoding) → lỗi, không trả nội dung sai', async () => {
    const { git } = makeKit();
    const repo = path.join(tmp(), 'repo');
    fs.mkdirSync(path.join(repo, '.claude/skills'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.claude/skills/a.bin'), Buffer.from([0xff, 0xfe, 0x00, 0x80]));
    const sha = await initRepo(git, repo);
    const cmd = (args: readonly string[]) => args.slice(args.findIndex((a) => a === 'ls-tree' || a === 'cat-file'));
    const lossy = createGitClient({
      gitPath: 'git', emptyHooksDir: 'x',
      runner: {
        run: (r) => git.run(r.cwd, cmd(r.args), r.stdin === undefined ? {} : { stdin: r.stdin }),
        runShell: () => Promise.reject(new Error('không dùng')),
      },
    });
    await expect(readTreeFiles(lossy, repo, sha, DIRS, LIMITS)).rejects.toMatchObject({ reason: 'git_failed' });
  }, 60_000);
});

describe('adapters/git — readPathsAt (T-05-11, F12 R2d)', () => {
  it('đọc đúng byte từng đường dẫn ở commit chỉ định, khớp nguyên văn; mỗi đường dẫn có một kết quả; không đọc working tree', async () => {
    const { git } = makeKit();
    const repo = path.join(tmp(), 'repo');
    const sha = await initRepo(git, repo, { 'w/a.md': 'ă', 'w/b.md': '', 'w/lon.md': 'xxxx', 'w/n\ufffd.md': 'n' });
    write(repo, { 'w/a.md': 'đã sửa', 'w/moi.md': 'mới' });
    const got = await readPathsAt(git, repo, sha, ['w/a.md', 'w/b.md', 'w/lon.md', 'w/moi.md', 'w/*.md', 'w/[ab].md', 'W/a.md', 'w/a.md/x'], 3);
    expect([...got].map(([p, r]) => [p, 'problem' in r ? r.problem : r.data && Buffer.from(r.data).toString('utf8'), 'bytes' in r && r.bytes])).toEqual([
      ['w/a.md', 'ă', 2], ['w/b.md', '', 0], ['w/lon.md', null, 4], ['w/moi.md', 'missing', false], ['w/*.md', 'missing', false], ['w/[ab].md', 'missing', false],
      ['W/a.md', 'missing', false], ['w/a.md/x', 'missing', false],
    ]);
    expect((await readPathsAt(git, repo, sha, [], 3)).size).toBe(0);
    // Tên có nửa cặp surrogate thành U+FFFD khi gửi cho git: không lấy file có đúng tên U+FFFD đó.
    expect([...(await readPathsAt(git, repo, sha, ['w/n\ud800.md'], 3))]).toEqual([['w/n\ud800.md', { problem: 'missing' }]]);
    await expect(readPathsAt(git, repo, 'HEAD', ['w/a.md'], 3)).rejects.toMatchObject({ code: 'workspace_error' });
  }, 60_000);

  it('thư mục, symlink, submodule → not_regular_file; thư mục giữa đường là symlink → missing; object mất → missing_blob', async () => {
    const { git } = makeKit();
    const repo = path.join(tmp(), 'repo');
    const base = await initRepo(git, repo, { 'w/p/a.md': 'a', 'w/x.sh': 'x' });
    const link = raw(repo, ['hash-object', '-w', '--stdin'], 'p');
    for (const entry of [`120000,${link},w/link`, `160000,${base},w/sub`, `100755,${raw(repo, ['rev-parse', 'HEAD:w/x.sh'])},w/x.sh`]) raw(repo, ['update-index', '--add', '--cacheinfo', entry]);
    raw(repo, ['update-index', '--add', '--info-only', '--cacheinfo', `100644,${'1'.repeat(40)},w/mat.md`]);
    const sha = raw(repo, ['commit-tree', raw(repo, ['write-tree', '--missing-ok']), '-m', 'x', '-p', base]);
    const got = await readPathsAt(git, repo, sha, ['w/p', 'w/link', 'w/link/a.md', 'w/sub', 'w/x.sh', 'w/mat.md'], 10);
    expect([...got.values()].map((r) => ('problem' in r ? r.problem : r.bytes))).toEqual(['not_regular_file', 'not_regular_file', 'missing', 'not_regular_file', 1, 'missing_blob']);
  }, 60_000);
});

describe('adapters/git — listPathsAt (T-15-13, F15 R21)', () => {
  it('mọi đường dẫn ở commit, chạy từ thư mục con vẫn tính từ gốc; submodule có `/` ở cuối; không đọc working tree, index', async () => {
    const { git } = makeKit();
    const repo = path.join(tmp(), 'repo');
    const base = await initRepo(git, repo, { 'a.txt': 'a', 'Có dấu/サブ/nhat ký.md': 'x' });
    raw(repo, ['update-index', '--add', '--cacheinfo', `160000,${base},vendor/lib`]);
    raw(repo, ['update-index', '--add', '--cacheinfo', `120000,${raw(repo, ['hash-object', '-w', '--stdin'], 'a.txt')},link`]);
    await git.run(repo, ['commit', '-q', '-m', 'sub']);
    const sha = raw(repo, ['rev-parse', 'HEAD']);
    write(repo, { 'moi.txt': 'm' });
    raw(repo, ['add', 'moi.txt']);
    const want = ['Có dấu/サブ/nhat ký.md', 'a.txt', 'link', 'vendor/lib/'];
    expect(await listPathsAt(git, repo, sha)).toEqual(want);
    expect(await listPathsAt(git, path.join(repo, 'Có dấu'), sha)).toEqual(want);
    expect(await listPathsAt(git, repo, base)).toEqual(['Có dấu/サブ/nhat ký.md', 'a.txt']);
  }, 60_000);

  it('sha rút gọn / ref, commit không có, danh sách bị cắt → ném, không trả danh sách thiếu', async () => {
    const { git } = makeKit();
    const repo = path.join(tmp(), 'repo');
    const sha = await initRepo(git, repo, { 'a.txt': 'a' });
    for (const bad of ['HEAD', sha.slice(0, 12), '0'.repeat(40)]) await expect(listPathsAt(git, repo, bad)).rejects.toThrow();
    const cut: typeof git = { ...git, run: async (...a) => ({ ...(await git.run(...a)), truncated: true }) };
    await expect(listPathsAt(cut, repo, sha)).rejects.toMatchObject({ reason: 'git_failed' });
  }, 60_000);
});

describe('adapters/git — treeChanges (T-15-14, T-15-21, 01 §6.5)', () => {
  it('thêm, sửa, xoá, đổi mode, đổi loại, submodule, đổi tên (xoá + thêm); chỉ so tree nên không cần blob; hai commit giống nhau → rỗng', async () => {
    const { git } = makeKit();
    const repo = path.join(tmp(), 'repo');
    const from = await initRepo(git, repo, { 'a.txt': 'a', 'b.txt': 'b', 'c/d ấ.txt': 'nội dung', 'e.txt': 'e', 'f.txt': 'f' });
    const oid = (f: string) => raw(repo, ['rev-parse', `${from}:${f}`]);
    // Git trên Windows không nhận tên có ký tự xuống dòng.
    const added = process.platform === 'win32' ? 'z mới.txt' : 'z\nmới.txt';
    raw(repo, ['update-index', '-z', '--index-info'], [
      `0 ${'0'.repeat(40)}\ta.txt`, `100755 ${oid('b.txt')}\tb.txt`, `0 ${'0'.repeat(40)}\tc/d ấ.txt`, `100644 ${oid('c/d ấ.txt')}\t${added}`,
      `120000 ${oid('e.txt')}\te.txt`, `160000 ${from}\tsub`, `100644 ${oid('a.txt')}\tf.txt`,
    ].map((l) => `${l}\0`).join(''));
    await git.run(repo, ['commit', '-q', '-m', 'đổi']);
    const to = raw(repo, ['rev-parse', 'HEAD']);
    const gone = oid('a.txt');
    fs.rmSync(path.join(repo, '.git/objects', gone.slice(0, 2), gone.slice(2)), { force: true });
    const c = (status: string, p: string, oldMode: string, newMode: string) => ({ status, path: p, oldMode, newMode });
    expect(await treeChanges(git, repo, from, to)).toEqual([
      c('D', 'a.txt', '100644', '000000'), c('M', 'b.txt', '100644', '100755'), c('D', 'c/d ấ.txt', '100644', '000000'), c('T', 'e.txt', '100644', '120000'),
      c('M', 'f.txt', '100644', '100644'), c('A', 'sub', '000000', '160000'), c('A', added, '000000', '100644'),
    ]);
    expect(await treeChanges(git, repo, to, to)).toEqual([]);
  }, 60_000);

  it('ref / sha rút gọn, commit không có, đọc bị cắt, tree thiếu → ném, không trả danh sách thiếu', async () => {
    const { git } = makeKit();
    const repo = path.join(tmp(), 'repo');
    const sha = await initRepo(git, repo, { 'a.txt': 'a', 'd/b.txt': 'b' });
    for (const bad of ['HEAD', sha.slice(0, 12), '0'.repeat(40)]) {
      await expect(treeChanges(git, repo, bad, sha)).rejects.toThrow();
      await expect(treeChanges(git, repo, sha, bad)).rejects.toThrow();
    }
    const empty = raw(repo, ['commit-tree', raw(repo, ['hash-object', '-t', 'tree', '-w', '--stdin'], ''), '-m', 'rỗng']);
    const cut: typeof git = { ...git, run: async (...a) => ({ ...(await git.run(...a)), truncated: true }) };
    await expect(treeChanges(cut, repo, empty, sha)).rejects.toMatchObject({ reason: 'git_failed' });
    const dir = raw(repo, ['rev-parse', `${sha}:d`]);
    fs.rmSync(path.join(repo, '.git/objects', dir.slice(0, 2), dir.slice(2)), { force: true });
    await expect(treeChanges(git, repo, empty, sha)).rejects.toThrow(/thiếu hoặc hỏng/);
  }, 60_000);

  it('AC-15-29: cùng kết quả và thứ tự với `git diff-tree -r --no-renames`: file ↔ thư mục, tên gần nhau, thư mục đổi tên, tên Unicode', async () => {
    const { git } = makeKit();
    const repo = path.join(tmp(), 'repo');
    const from = await initRepo(git, repo, { 'x': 'x', 'a.b': '1', 'a/c': '2', 'a-b': '3', 'p/q/r/s.txt': 's', 'p/q/t.txt': 't', 'đ/ấ.md': 'ấ', 'giu/nguyen.txt': 'g' });
    const oid = (f: string) => raw(repo, ['rev-parse', `${from}:${f}`]);
    const z = '0'.repeat(40);
    raw(repo, ['update-index', '-z', '--index-info'], [
      `0 ${z}\tx`, `100644 ${oid('x')}\tx/y`, `0 ${z}\ta/c`, `100644 ${oid('a/c')}\ta`, `0 ${z}\tp/q/r/s.txt`, `0 ${z}\tp/q/t.txt`,
      `100644 ${oid('p/q/r/s.txt')}\tp2/q/r/s.txt`, `100644 ${oid('p/q/t.txt')}\tp2/q/t.txt`, `100755 ${oid('đ/ấ.md')}\tđ/ấ.md`, `160000 ${from}\ta.b`,
    ].map((l) => `${l}\0`).join(''));
    await git.run(repo, ['commit', '-q', '-m', 'đổi']);
    const to = raw(repo, ['rev-parse', 'HEAD']);
    const parts = execFileSync('git', ['diff-tree', '-r', '-z', '--raw', '--no-renames', from, to], { cwd: repo }).toString('utf8').split('\0');
    const want = [];
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const [oldMode, newMode, , , status] = (parts[i] as string).slice(1).split(' ');
      want.push({ status, path: parts[i + 1], oldMode, newMode });
    }
    expect(want.length).toBeGreaterThan(8);
    expect(await treeChanges(git, repo, from, to)).toEqual(want);
    expect(await treeChanges(git, repo, to, from)).toHaveLength(want.length);
  }, 60_000);

  it('AC-15-29: replace object không đổi được kết quả: đọc đúng object theo mã băm, không thì ném', async () => {
    const { git } = makeKit();
    const repo = path.join(tmp(), 'repo');
    const from = await initRepo(git, repo, { 'a.txt': 'a' });
    write(repo, { '.aidev/memory/moi.md': 'm' });
    await git.run(repo, ['add', '-A']);
    await git.run(repo, ['commit', '-q', '-m', 'memory']);
    const to = raw(repo, ['rev-parse', 'HEAD']);
    raw(repo, ['replace', `${to}^{tree}`, `${from}^{tree}`]);
    expect(raw(repo, ['diff-tree', '-r', '--name-only', from, to])).toBe('');
    expect(await treeChanges(git, repo, from, to)).toEqual([{ status: 'A', path: '.aidev/memory/moi.md', oldMode: '000000', newMode: '100644' }]);
    // Client bật lại replace (đè `core.useReplaceRefs=false` của safetyConfig): nội dung sai mã băm → ném, không ra "không đổi".
    const replacing: typeof git = { ...git, run: (cwd, args, o) => git.run(cwd, ['-c', 'core.useReplaceRefs=true', ...args], o) };
    await expect(treeChanges(replacing, repo, from, to)).rejects.toThrow(/thiếu hoặc hỏng/);
  }, 60_000);
});
