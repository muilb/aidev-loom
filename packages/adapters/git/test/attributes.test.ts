// cleanTree: cây phải đúng là bản checkout của HEAD, kể cả khi git chuyển đổi file theo thuộc tính (02 §6.4, INV-07).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { attributeSources, hasOddIdent, trackedFiles } from '../src/attributes.ts';
import { type GitClient, cleanTree, worktreeGitDir } from '../src/index.ts';
import { initRepo, makeKit, refresh, tmp, write } from './helpers.ts';
import { copyTemplate, once } from './template.ts';

const { git, ws } = makeKit();
const HEX = '0123456789abcdef0123456789abcdef01234567';

interface Tree {
  repo: string;
  wt: string;
  gitDir: string;
}
type Files = Record<string, string>;

async function commit(dir: string, files: Files = {}): Promise<void> {
  write(dir, files);
  await git.run(dir, ['add', '-A']);
  await git.run(dir, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'đổi']);
}
const WT = 'worktree phiên';
const template = once(async (_key, files: Files, more: Files) => {
  const root = tmp('thuộc tính ');
  const repo = path.join(root, 'repo');
  await initRepo(git, repo, { '.gitignore': '*.tmp\nnode_modules/\n', ...files });
  fs.appendFileSync(path.join(repo, '.git', 'config'), '[filter "hoa"]\n\tclean = tr a-z A-Z\n\tsmudge = tr A-Z a-z\n');
  if (Object.keys(more).length > 0) await commit(repo, more);
  await git.run(repo, ['worktree', 'add', '-q', '--detach', path.join(root, WT), 'HEAD']);
  return root;
});
/** Repo có `files` (ghi trước khi có thuộc tính nào), filter `hoa` dev khai sẵn, và worktree liên kết. Ca cùng nội dung thì chép cùng một bản mẫu. */
async function setup(files: Files, more: Files = {}): Promise<Tree> {
  const root = copyTemplate(await template(JSON.stringify([files, more]), files, more));
  const [repo, wt] = [path.join(root, 'repo'), path.join(root, WT)];
  await refresh(git, wt);
  return { repo, wt, gitDir: await worktreeGitDir(git, repo, wt) };
}
async function worktree(repo: string, name = WT): Promise<Tree> {
  const wt = path.join(path.dirname(repo), name);
  await git.run(repo, ['worktree', 'add', '-q', '--detach', wt, 'HEAD']);
  return { repo, wt, gitDir: await worktreeGitDir(git, repo, wt) };
}
async function expectRefused({ wt, gitDir }: Tree, message: string, g: GitClient = git): Promise<void> {
  write(wt, { 'x.tmp': 'x' });
  const err = await cleanTree(g, { worktree: wt, gitDir, keepDirs: [] }).catch((e: unknown) => e);
  expect(err).toMatchObject({ reason: 'dirty_tree' });
  expect((err as Error).message).toContain(message);
  expect(fs.existsSync(path.join(wt, 'x.tmp'))).toBe(true);
}
async function expectClean({ wt, gitDir }: Tree, sparse?: string[]): Promise<void> {
  write(wt, { 'x.tmp': 'x' });
  await cleanTree(git, { worktree: wt, gitDir, keepDirs: ['node_modules'], ...(sparse ? { sparse } : {}) });
  expect(fs.existsSync(path.join(wt, 'x.tmp'))).toBe(false);
}
/** Điều kiện của mỗi ca từ chối: `add` xong, riêng git thì thấy cây đúng bằng HEAD. */
async function expectUnseen(dir: string): Promise<void> {
  await git.run(dir, ['add', '-u']);
  expect(await git.out(dir, ['status', '--porcelain'])).toBe('');
}
/** Đường dẫn trong thư mục chung của repo. */
const inGit = (t: Tree, rel: string): string => path.join(t.repo, '.git', ...rel.split('/'));
const exclude = (t: Tree): void => write(path.join(t.repo, '.git', 'info'), { exclude: '.gitattributes\n' });

/** Mỗi loại chuyển đổi: nội dung trong HEAD, và nội dung khác trên đĩa mà với `attr` thì git coi là một. */
const KINDS = [
  ['ident', 'ident', 'một $Id$ hai\n', 'một $Id: ba bốn $ hai\n'],
  ['working-tree-encoding', 'working-tree-encoding=UTF-16LE', Buffer.from('dia.').toString('utf16le'), 'dia.'],
  ['filter có sẵn', 'filter=hoa', 'DIA\n', 'dia\n'],
] as const;

describe('hasOddIdent, trackedFiles', () => {
  it.each([
    ['$Id$', false], [`$Id: ${HEX} $`, false], [`a $Id: ${HEX}${HEX.slice(0, 24)} $ b $Id$`, false], ['không có', false], ['$Id: chưa đóng', false], ['$Id: xuống\ndòng $', false],
    ['$Id: x $', true], ['$Id:$', true], ['$Id:  $', true], [`$Id: ${HEX}$`, true], [`$Id:${HEX} $`, true], [`$Id: ${HEX} x $`, true], [`$Id: ${HEX.toUpperCase()} $`, true],
    ['$Id: xuống\ndòng $Id: x $', true], [`$Id: ${HEX} $Id: x $`, false], [`$Id: ${HEX} $$Id: x $`, true], [`$Id: ${HEX.slice(1)} $`, true],
  ])('%j → %s', (text, odd) => {
    expect(hasOddIdent(text)).toBe(odd);
  });

  it('INV-07: cùng kết luận với git trên chuỗi ngẫu nhiên', async () => {
    const dir = tmp('ident ngẫu nhiên ');
    await initRepo(git, dir, { '.gitattributes': '* ident\n' });
    const parts = ['$', '$Id', '$Id:', '$Id$', ' ', 'a', '\n', '\r\n', ':', 'Id', `$Id: ${HEX} $`, ` ${HEX} `];
    let seed = 7;
    const pick = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
    const texts = Array.from({ length: 400 }, () => Array.from({ length: 2 + pick(8) }, () => parts[pick(parts.length)]).join(''));
    write(dir, Object.fromEntries(texts.map((t, i) => [`f${i}`, t])));
    // Mã băm khi không qua bộ lọc nào, tính thẳng thay vì ghi thêm 400 file: đĩa của máy CI có lúc nghẽn, ca này từng quá 20 giây.
    const kept = texts.map((t) => t.replace(/\$Id: [0-9a-f]{40} \$/g, '$Id$')).map((t) => createHash('sha1').update(`blob ${Buffer.byteLength(t)}\0${t}`).digest('hex'));
    const names = texts.map((_, i) => `f${i}\n`).join('');
    const seen = (await git.run(dir, ['hash-object', '--stdin-paths'], { stdin: names })).stdout.trim().split('\n');
    expect(texts.map((t, i) => [t, seen[i] !== kept[i]])).toEqual(texts.map((t) => [t, hasOddIdent(t)]));
  });

  it('trackedFiles: mọi thư mục cha có file, trừ thư mục chỉ có submodule', () => {
    const rec = (mode: string, p: string): string => `${mode} ${HEX} 0\t${p}\0`;
    const t = trackedFiles([rec('100644', 'a/b/c/x'), rec('100644', 'a/b/.gitattributes'), rec('120000', 'd/.GitAttributes'), rec('160000', 'e/sm'), rec('100644', 'z\ty')].join(''));
    expect([...t.dirs].sort()).toEqual(['', 'a/', 'a/b/', 'a/b/c/', 'd/']);
    expect(t.files).toEqual(['a/b/c/x', 'a/b/.gitattributes', 'd/.GitAttributes', 'z\ty']);
    expect([...t.attrs]).toEqual([['a/b/.gitattributes', { mode: '100644', oid: HEX }], ['d/.GitAttributes', { mode: '120000', oid: HEX }]]);
    expect([...trackedFiles('').dirs]).toEqual([]);
  });
});

describe('cleanTree: thuộc tính trong cây phải là của HEAD (02 §6.4)', { timeout: 60_000 }, () => {
  it.each(KINDS.flatMap(([kind, attr, head, disk]) => ['', 'gói/', 'gói/sâu/'].map((at) => [kind, at, attr, head, disk] as const)))('INV-07: %s, .gitattributes ngoài HEAD ở thư mục "%s" → từ chối; bỏ file đó và trả nội dung → sạch', async (_kind, at, attr, head, disk) => {
    const t = await setup({ 'gói/sâu/x.js': head });
    exclude(t);
    write(t.wt, { [`${at}.gitattributes`]: `*.js ${attr}\n`, 'gói/sâu/x.js': disk });
    await expectUnseen(t.wt);
    await expectRefused(t, `${at}.gitattributes`);
    fs.rmSync(path.join(t.wt, at, '.gitattributes'));
    write(t.wt, { 'gói/sâu/x.js': head });
    await expectUnseen(t.wt);
    await expectClean(t);
  });

  it('INV-07: .gitattributes đã track khác HEAD mà thuộc tính của chính nó làm git coi là một → từ chối', async () => {
    const t = await setup({ '.gitattributes': '.GITATTRIBUTES FILTER=HOA\n*.JS FILTER=HOA\n', 'a.js': 'DIA\n' });
    write(t.wt, { '.gitattributes': '.gitattributes filter=hoa\n*.js filter=hoa\n', 'a.js': 'dia\n' });
    await expectUnseen(t.wt);
    await expectRefused(t, '.gitattributes');
  });

  it('INV-07: file attributes là link, hay chỉ trùng tên không phân biệt hoa thường với file của HEAD → từ chối', async () => {
    const t = await setup({ 'a.js': 'a\n' });
    exclude(t);
    const outside = path.join(tmp('ngoài '), 'thuộc tính');
    fs.writeFileSync(outside, '* text\n');
    let linked = true;
    try {
      fs.symlinkSync(outside, path.join(t.wt, '.gitattributes'), 'file');
    } catch {
      linked = false; // Windows không có quyền tạo symlink.
    }
    if (linked) await expectRefused(t, '.gitattributes');
    // Hệ file không phân biệt hoa thường: hai tên là một file, và bản của HEAD thì hợp lệ.
    const u = await setup({ 'd/.GitAttributes': '* text\n', 'd/a.js': 'a\n' });
    await expectClean(u);
    if (fs.existsSync(path.join(u.wt, 'd', '.gitattributes'))) return;
    exclude(u);
    write(u.wt, { 'd/.gitattributes': '* text\n' });
    await expectRefused(u, 'd/.gitattributes');
  });

  it('INV-07: trong submodule → từ chối', async () => {
    const root = tmp('thuộc tính submodule ');
    const lib = path.join(root, 'lib');
    await initRepo(git, lib, { 'x.js': 'một $Id$\n' });
    const repo = path.join(root, 'repo');
    await initRepo(git, repo, { '.gitignore': '*.tmp\n' });
    await git.run(repo, ['submodule', 'add', '-q', lib, 'sm']);
    await commit(repo);
    const t = await worktree(repo);
    await git.run(t.wt, ['submodule', 'update', '--init', '-q']);
    const sub = path.join(t.wt, 'sm');
    const info = path.join(await git.out(sub, ['rev-parse', '--absolute-git-dir']), 'info');
    await expectClean(t);
    write(sub, { 'x.js': 'một $Id: hai $\n' });
    write(info, { attributes: '*.js ident\n' });
    await expectUnseen(sub);
    await expectRefused(t, 'x.js');
    write(info, { attributes: '', exclude: '.gitattributes\n' });
    write(sub, { '.gitattributes': '*.js ident\n' });
    await expectUnseen(sub);
    await expectRefused(t, '.gitattributes');
  });
});

describe('cleanTree: ident từ mọi nguồn (02 §6.4)', { timeout: 60_000 }, () => {
  const [, , head, disk] = KINDS[0];
  it.each([['info/attributes'], ['core.attributesFile'], ['macro'], ['HEAD']])('INV-07: %s bật ident, file có đoạn khác bản checkout → từ chối; checkout lại → sạch', async (from) => {
    const t = await setup({ 'a.js': head }, from === 'HEAD' ? { '.gitattributes': '*.js ident\n' } : {});
    if (from === 'core.attributesFile') {
      const file = path.join(tmp('toàn cục '), 'attributes');
      fs.writeFileSync(file, '*.js ident\n');
      await git.run(t.repo, ['config', 'core.attributesFile', file.replace(/\\/g, '/')]);
    } else if (from !== 'HEAD') write(inGit(t, 'info'), { attributes: from === 'macro' ? '[attr]rieng ident\n*.js rieng\n' : '*.js ident\n' });
    write(t.wt, { 'a.js': disk });
    await expectUnseen(t.wt);
    await expectRefused(t, 'a.js');
    fs.rmSync(path.join(t.wt, 'a.js'));
    await git.run(t.wt, ['checkout', '-q', '--', 'a.js']);
    expect(fs.readFileSync(path.join(t.wt, 'a.js'), 'utf8')).toMatch(/\$Id: [0-9a-f]{40} \$/);
    await expectClean(t);
  });

  it('INV-07: ident trên file UTF-16 → so theo chữ; cùng byte mà không khai mã hoá → không chặn', async () => {
    const utf16 = (text: string): Buffer => Buffer.from(`\uFEFF${text}`, 'utf16le');
    const t = await setup({ 'a.js': 'x\n' }, { '.gitattributes': '*.txt ident working-tree-encoding=UTF-16\n*.bin ident\n' });
    fs.writeFileSync(path.join(t.wt, 'a.txt'), utf16('x $Id$ y\n'));
    fs.writeFileSync(path.join(t.wt, 'b.bin'), utf16('x $Id: z $ y\n'));
    await commit(t.wt);
    await expectClean(t);
    fs.writeFileSync(path.join(t.wt, 'a.txt'), utf16('x $Id: z $ y\n'));
    await expectUnseen(t.wt);
    await expectRefused(t, 'a.txt');
  });

  it('INV-07: file có ident không đọc được → từ chối', async (ctx) => {
    const t = await setup({ 'a.js': head }, { '.gitattributes': '*.js ident\n' });
    const file = path.join(t.wt, 'a.js');
    fs.chmodSync(file, 0);
    try {
      let denied = false;
      try {
        fs.readFileSync(file);
      } catch {
        denied = true;
      }
      // Windows và root bỏ qua quyền đọc.
      if (!denied) return ctx.skip('máy này không chặn được bằng quyền đọc');
      await expectRefused(t, 'a.js');
    } finally {
      fs.chmodSync(file, 0o644);
    }
  });

  it('checkout mới, sửa rồi commit (còn mã băm cũ), file mới có $Id$, symlink → sạch', async () => {
    const t = await setup({ 'a.js': head, 'b.js': 'b\n' }, { '.gitattributes': '* ident\n# $Id$\n' });
    await git.run(t.repo, ['update-index', '--add', '--cacheinfo', `120000,${await git.out(t.repo, ['rev-parse', 'HEAD:a.js'])},liên kết`]);
    await git.run(t.repo, ['commit', '-q', '-m', 'link']);
    const u = await worktree(t.repo, 'wt 2');
    expect(fs.readFileSync(path.join(u.wt, '.gitattributes'), 'utf8')).toMatch(/\$Id: [0-9a-f]{40} \$/);
    await expectClean(u);
    fs.appendFileSync(path.join(u.wt, 'a.js'), 'thêm\n');
    await commit(u.wt, { 'mới.js': '// $Id$\n' });
    await expectClean(u);
  });
});

describe('cleanTree: đối chứng về thuộc tính (02 §6.4)', { timeout: 60_000 }, () => {
  it('filter, working-tree-encoding, eol khai trong HEAD → sạch', async () => {
    const t = await setup({ 'a.txt': 'a\n' }, { '.gitattributes': '* text=auto eol=lf\n*.hoa filter=hoa\n*.u16 working-tree-encoding=UTF-16\n*.crlf eol=crlf\n' });
    fs.writeFileSync(path.join(t.wt, 'c.u16'), Buffer.from('\uFEFFtệp\n', 'utf16le'));
    await commit(t.wt, { 'b.hoa': 'chu thuong\n', 'd.crlf': 'một\r\nhai\r\n' });
    await expectClean(t);
    await git.run(t.wt, ['branch', '-f', 'x']);
    await git.run(t.repo, ['reset', '-q', '--hard', 'x']);
    await expectClean(await worktree(t.repo, 'wt 2'));
  });

  it('.gitattributes trên đĩa là CRLF, trong HEAD là LF, và ngược lại (HEAD giữ CRLF) → sạch', async () => {
    const t = await setup({ 'a.txt': 'a\n', 'd/.gitattributes': '*.x -text\r\n', 'd/b.x': 'b\n' }, { '.gitattributes': '* text=auto\n*.md text\n' });
    expect((await git.run(t.wt, ['show', 'HEAD:d/.gitattributes'])).stdout).toContain('\r\n');
    write(t.wt, { '.gitattributes': '* text=auto\r\n*.md text\r\n' });
    await expectUnseen(t.wt);
    await expectClean(t);
    expect(fs.readFileSync(path.join(t.wt, '.gitattributes'), 'utf8')).toContain('\r\n');
  });

  it('.gitattributes ở thư mục không có file đã track (node_modules, thư mục sinh ra) → không chặn; bản thừa bị xoá', async () => {
    const t = await setup({ 'src/a.js': 'a\n' });
    write(t.wt, { 'node_modules/p/.gitattributes': '* ident\n', 'dist/.gitattributes': '* ident\n' });
    await expectClean(t);
    expect([fs.existsSync(path.join(t.wt, 'node_modules/p/.gitattributes')), fs.existsSync(path.join(t.wt, 'dist'))]).toEqual([true, false]);
  });

  it('thư mục tên .gitattributes → git không đọc, không chặn', async () => {
    const t = await setup({ 'a.js': 'a\n', 'd/.gitattributes/x': 'x\n' });
    fs.mkdirSync(path.join(t.wt, '.gitattributes'));
    await expectClean(t);
  });

  it('dev có sẵn info/attributes và core.attributesFile → sạch', async () => {
    const t = await setup({ 'a.js': 'a\n', 'b.bin': 'b\r\n' });
    const file = path.join(tmp('toàn cục '), 'attributes');
    fs.writeFileSync(file, '*.md diff=markdown\n* ident\n');
    await git.run(t.repo, ['config', 'core.attributesFile', file.replace(/\\/g, '/')]);
    write(inGit(t, 'info'), { attributes: '*.bin -text\n' });
    await expectClean(t);
  });

  it.runIf(process.platform === 'linux')('thư mục và file tên không phải UTF-8 → vẫn kiểm đúng', async () => {
    const t = await setup({ 'a.js': 'a\n' }, { '.gitattributes': '*.js ident\n' });
    const at = (name: string): Buffer => Buffer.concat([Buffer.from(`${t.wt}/d`), Buffer.from([0xe9]), Buffer.from(name)]);
    fs.mkdirSync(at(''));
    fs.writeFileSync(at('/x.js'), '// $Id$\n');
    await commit(t.wt);
    await expectClean(t);
    fs.writeFileSync(at('/x.js'), '// $Id: x $\n');
    await expectRefused(t, 'x.js');
    fs.writeFileSync(at('/x.js'), '// $Id$\n');
    exclude(t);
    fs.writeFileSync(at('/.gitattributes'), '* text\n');
    await expectRefused(t, '.gitattributes');
  });
});

describe('cleanTree: .gitattributes chỉ có trong HEAD, worktree sparse (02 §6.4)', { timeout: 60_000 }, () => {
  const FILES = { 'trong/x.js': 'x\n', 'ngoài/.gitattributes': '*.js text\n', 'ngoài/sâu/t.js': 'một $Id$\n' };
  async function sparse(repo: string): Promise<Tree> {
    const wt = path.join(path.dirname(repo), 'wt sparse');
    const { gitDir } = await ws.addWorktree({ repo, path: wt, branch: 'aidev/s6/thuoc-tinh', startSha: await git.out(repo, ['rev-parse', 'HEAD']), sparse: ['trong'] });
    return { repo, wt, gitDir };
  }
  /** Tạo lại file ngoài cone, không còn cờ skip-worktree. */
  async function bringBack(t: Tree, text: string): Promise<void> {
    write(t.wt, { 'ngoài/sâu/t.js': text });
    await git.run(t.wt, ['update-index', '--no-skip-worktree', 'ngoài/sâu/t.js']);
    await git.run(t.wt, ['update-index', 'ngoài/sâu/t.js']);
  }

  it('INV-07: nội dung trong kho object sai mã băm mà có file chịu ảnh hưởng → từ chối; không có file nào → không đọc', async () => {
    const repo = path.join(tmp('thuộc tính sparse '), 'repo');
    await initRepo(git, repo, { '.gitignore': '*.tmp\n', ...FILES });
    const t = await sparse(repo);
    const oid = await git.out(repo, ['rev-parse', 'HEAD:ngoài/.gitattributes']);
    const file = path.join(repo, '.git', 'objects', oid.slice(0, 2), oid.slice(2));
    const real = fs.readFileSync(file);
    const body = Buffer.from('*.js ident\n');
    fs.rmSync(file);
    fs.writeFileSync(file, zlib.deflateSync(Buffer.concat([Buffer.from(`blob ${body.length}\0`), body])));
    await expectClean(t, ['trong']);
    await bringBack(t, 'một $Id: hai $\n');
    const run = (): Promise<unknown> => cleanTree(git, { worktree: t.wt, gitDir: t.gitDir, keepDirs: [], sparse: ['trong'] });
    await expect(run()).rejects.toThrow('không khớp mã băm');
    fs.rmSync(file);
    fs.writeFileSync(file, real);
    // Thuộc tính thật không bật ident: chính git thấy file khác.
    await expect(run()).rejects.toThrow('t.js');
    await bringBack(t, 'một $Id$\n');
    await run();
  });

  it('partial clone, nguồn không còn, worktree sparse → sạch, không tải thêm', async () => {
    const root = tmp('thuộc tính partial ');
    const src = path.join(root, 'nguồn');
    await initRepo(git, src, { '.gitignore': '*.tmp\n', ...FILES });
    await git.run(src, ['config', 'uploadpack.allowFilter', 'true']);
    const repo = path.join(root, 'repo');
    await git.run(root, ['clone', '-q', '--no-checkout', '--filter=blob:none', `file://${src.replace(/\\/g, '/').replace(/^(?=[A-Za-z]:)/, '/')}`, repo]);
    const t = await sparse(repo);
    const missing = async (): Promise<number> => (await git.out(repo, ['rev-list', '--objects', '--missing=print', 'HEAD'])).split('\n').filter((l) => l.startsWith('?')).length;
    const before = await missing();
    expect(before).toBeGreaterThan(0);
    fs.renameSync(src, `${src} cũ`);
    await expectClean(t, ['trong']);
    expect(await missing()).toBe(before);
  });

  it.runIf(process.platform === 'linux')('INV-07: file tên không phải UTF-8 có đoạn ident lạ → từ chối', async () => {
    const repo = path.join(tmp('thuộc tính sparse byte '), 'repo');
    await initRepo(git, repo, { '.gitignore': '*.tmp\n', '.gitattributes': '*.js ident\n', ...FILES });
    const name = Buffer.concat([Buffer.from('/x'), Buffer.from([0xe9]), Buffer.from('.js')]);
    fs.writeFileSync(Buffer.concat([Buffer.from(repo), name]), 'một $Id$\n');
    await commit(repo);
    const t = await sparse(repo);
    await expectClean(t, ['trong']);
    fs.writeFileSync(Buffer.concat([Buffer.from(t.wt), name]), 'một $Id: hai $\n');
    await expectUnseen(t.wt);
    await expect(cleanTree(git, { worktree: t.wt, gitDir: t.gitDir, keepDirs: [], sparse: ['trong'] })).rejects.toThrow('$Id');
  });

  it.runIf(process.platform !== 'win32')('INV-07: .gitattributes là link: chỉ nhận khi HEAD cũng là link và cùng đích', async () => {
    const dir = tmp('thuộc tính link ');
    await initRepo(git, dir, { 'a.js': 'a\n' });
    const file = path.join(dir, '.gitattributes');
    fs.symlinkSync('a.js', file);
    await commit(dir);
    const stage = (await git.run(dir, ['ls-files', '--stage', '-z'], { stdoutEncoding: 'latin1' })).stdout;
    expect((await attributeSources(git, dir, stage)).problem).toBeNull();
    expect((await attributeSources(git, dir, stage.replace('120000', '100644'))).problem).toContain('.gitattributes');
    fs.rmSync(file);
    fs.symlinkSync('b.js', file);
    expect((await attributeSources(git, dir, stage)).problem).toContain('.gitattributes');
  });

  it('chỉ hỏi kho object khi cần; output lạ → từ chối', async () => {
    const dir = tmp('thuộc tính kho ');
    await initRepo(git, dir, FILES);
    const stage = execFileSync('git', ['ls-files', '--stage', '-z'], { cwd: dir }).toString('latin1');
    const seen: string[] = [];
    const g = (stdout?: string): GitClient => ({
      ...git,
      run: async (cwd, args, o) => {
        seen.push(args.join(' '));
        const res = await git.run(cwd, args, o);
        return stdout === undefined ? res : { ...res, stdout };
      },
    });
    expect(await attributeSources(g(), dir, stage)).toEqual({ problem: null, present: null });
    expect(seen).toEqual([]);
    fs.rmSync(path.join(dir, 'ngoài', '.gitattributes'));
    expect(await attributeSources(g(), dir, stage)).toEqual({ problem: null, present: ['ngoài/sâu/t.js', 'trong/x.js'].map((f) => Buffer.from(f).toString('latin1')) });
    expect(seen).toEqual(['cat-file --batch']);
    expect((await attributeSources(g(''), dir, stage)).problem).toContain('không khớp mã băm');
    fs.rmSync(path.join(dir, 'ngoài', 'sâu'), { recursive: true });
    expect(await attributeSources(g(''), dir, stage)).toEqual({ problem: null, present: ['trong/x.js'] });
  });
});
