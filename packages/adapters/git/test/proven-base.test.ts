// Commit base của session (LFS, submodule), tác giả commit hiện cho dev, và ref của branch: kho git thiếu hay hỏng thì báo, không
// coi như không có (02 §3.9, F10 R1e, F12 R2b; T-10-08).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { RepoObjectError, commitOf, hasSubmodulesAt, lastCommitOf, lfsRequiredAt, readTreeFiles } from '../src/index.ts';
import { objectHash } from '../src/tree-hash.ts';
import { initRepo, makeKit, tmp, write } from './helpers.ts';
import { dropLoose, putLoose, raw, store } from './object-store.ts';

const LFS = '*.bin filter=lfs diff=lfs merge=lfs -text\n';
async function repoOf(files: Record<string, string>) {
  const { git } = makeKit();
  const repo = path.join(tmp('base '), 'kho dự án');
  const sha = await initRepo(git, repo, files);
  return { git, repo, sha, objects: store(repo), oid: (rev: string) => raw(repo, ['rev-parse', rev]).toString().trim() };
}
const fresh = () => makeKit().git;

describe('LFS và submodule ở commit base', { timeout: 60_000 }, () => {
  it.each([
    ['gốc', { '.gitattributes': LFS }, true], ['thư mục con', { 'a/ảnh/.gitattributes': `# x\r\n*.psd  filter=lfs\r\n` }, true], ['một dòng không xuống dòng', { '.gitattributes': 'filter=lfs' }, true],
    ['không có', { 'a.txt': LFS }, false], ['filter khác', { '.gitattributes': '*.a filter=lfs2\n*.b xfilter=lfs\n*.c -filter\n' }, false], ['tên gần giống', { 'x.gitattributes': LFS, '.gitattributes.bak': LFS }, false],
  ])('lfsRequiredAt: %s', async (_, files, want) => {
    const t = await repoOf({ 'x.txt': '1\n', ...files });
    expect(await lfsRequiredAt(t.git, t.repo, t.sha)).toBe(want);
  });

  it('symlink .gitattributes không tính; .gitmodules ở gốc mới tính', async () => {
    const t = await repoOf({ 'a.txt': LFS, 'a/.gitmodules': 'x\n' });
    raw(t.repo, ['update-index', '--add', '--cacheinfo', `120000,${t.oid('HEAD:a.txt')},.gitattributes`]);
    raw(t.repo, ['commit', '-q', '-m', 'x']);
    expect([await lfsRequiredAt(t.git, t.repo, t.oid('HEAD')), await hasSubmodulesAt(t.git, t.repo, t.oid('HEAD'))]).toEqual([false, false]);
    write(t.repo, { '.gitmodules': '' });
    raw(t.repo, ['add', '.gitmodules']);
    raw(t.repo, ['commit', '-q', '-m', 'x']);
    expect(await hasSubmodulesAt(t.git, t.repo, t.oid('HEAD'))).toBe(true);
  });

  it('INV-21: file, thư mục hay commit khác nội dung, thiếu → ném, không phải "không có"; trả lại thì đọc được', async () => {
    const t = await repoOf({ '.gitattributes': 'a\n', 'trong/.gitattributes': LFS, '.gitmodules': '[submodule "x"]\n', 'b.txt': '1\n' });
    const entry = (name: string, oid: string): Buffer => Buffer.concat([Buffer.from(`100644 ${name}\0`), Buffer.from(oid, 'hex')]);
    const plain = Buffer.from(entry('b.txt', t.oid('HEAD:b.txt')));
    const spoiled: [string, 'commit' | 'tree' | 'blob', Buffer, ((repo: string, sha: string) => Promise<unknown>)[]][] = [
      ['HEAD:trong/.gitattributes', 'blob', Buffer.from('b\n'), [(r, s) => lfsRequiredAt(fresh(), r, s)]],
      ['HEAD:trong', 'tree', plain, [(r, s) => lfsRequiredAt(fresh(), r, s)]],
      ['HEAD^{tree}', 'tree', plain, [(r, s) => lfsRequiredAt(fresh(), r, s), (r, s) => hasSubmodulesAt(fresh(), r, s)]],
      ['HEAD', 'commit', raw(t.repo, ['cat-file', 'commit', 'HEAD']).subarray(0, -1), [(r, s) => lfsRequiredAt(fresh(), r, s), (r, s) => hasSubmodulesAt(fresh(), r, s)]],
    ];
    for (const [rev, type, other, reads] of spoiled) {
      const oid = t.oid(rev);
      const real = raw(t.repo, ['cat-file', type, oid]);
      for (const body of [other, null]) {
        if (body) putLoose(t.objects, oid, type, body);
        else dropLoose(t.objects, oid);
        for (const read of reads) await expect(read(t.repo, t.sha), `${rev} ${body ? 'khác' : 'thiếu'}`).rejects.toBeInstanceOf(RepoObjectError);
      }
      putLoose(t.objects, oid, type, real);
    }
    expect([await lfsRequiredAt(fresh(), t.repo, t.sha), await hasSubmodulesAt(fresh(), t.repo, t.sha)]).toEqual([true, true]);
  });
});

describe('tác giả của commit gần nhất đổi file', { timeout: 60_000 }, () => {
  it('đúng như git, cả commit ghi encoding khác UTF-8 và tên rỗng', async () => {
    const t = await repoOf({ 'a.txt': '1\n' });
    const tree = t.oid('HEAD^{tree}');
    const commits: [string, string][] = [
      [`author Trần Hải <h@x.invalid> 1 +0700\ncommitter c <c@x> 1 +0000\n\nauthor Khác <k@x> 1 +0000\n`, 'Trần Hải <h@x.invalid>'],
      [`author Jos\xe9 <j@x> 1 +0000\ncommitter c <c@x> 1 +0000\nencoding ISO-8859-1\n\nx\n`, 'José <j@x>'],
    ];
    for (const [i, [rest, want]] of commits.entries()) {
      const body = Buffer.concat([Buffer.from(`tree ${tree}\n`), Buffer.from(rest, i === 1 ? 'latin1' : 'utf8')]);
      const sha = objectHash('commit', body.toString('latin1'), 40);
      putLoose(t.objects, sha, 'commit', body);
      expect(await lastCommitOf(fresh(), t.repo, sha, 'a.txt')).toEqual({ sha, author: want });
      expect(raw(t.repo, ['log', '-1', '--format=%an <%ae>', sha]).toString().trim()).toBe(want);
    }
  });

  it('INV-21: commit hiện ra có nội dung khác → ném, không trả tác giả của nội dung đó', async () => {
    const t = await repoOf({ 'a.txt': '1\n' });
    write(t.repo, { 'b.txt': '1\n' });
    raw(t.repo, ['add', '-A']);
    raw(t.repo, ['commit', '-q', '-m', 'x']);
    const real = raw(t.repo, ['cat-file', 'commit', t.sha]);
    putLoose(t.objects, t.sha, 'commit', Buffer.from(real.toString().replace(/^author [^>]*>/m, 'author Khác <k@x>')));
    await expect(lastCommitOf(fresh(), t.repo, t.oid('HEAD'), 'a.txt')).rejects.toBeInstanceOf(RepoObjectError);
    putLoose(t.objects, t.sha, 'commit', real);
    expect(await lastCommitOf(fresh(), t.repo, t.oid('HEAD'), 'a.txt')).toEqual({ sha: t.sha, author: 'S6 Test <s6@example.invalid>' });
  });

  it('INV-21: cây của một commit cũ khác nội dung → ném, không trả tác giả của commit khác; file bị xoá, merge → như git', async () => {
    const t = await repoOf({ 'kho/a.txt': '0\n' });
    const save = (text: string, name: string): string => {
      write(t.repo, { 'kho/a.txt': text });
      raw(t.repo, ['-c', `user.name=${name}`, 'commit', '-qam', name]);
      return t.oid('HEAD');
    };
    const first = save('1\n', 'Một');
    const second = save('2\n', 'Hai');
    expect(await lastCommitOf(fresh(), t.repo, second, 'kho/a.txt')).toEqual({ sha: second, author: 'Hai <s6@example.invalid>' });
    const old = t.oid(`${first}:kho`);
    const real = raw(t.repo, ['cat-file', 'tree', old]);
    // Engine đã nhớ cây thật từ trước, hay chưa nhớ: cả hai đều không nhận commit sai.
    const warm = fresh();
    await lastCommitOf(warm, t.repo, first, 'kho/a.txt');
    putLoose(t.objects, old, 'tree', raw(t.repo, ['cat-file', 'tree', `${second}:kho`]));
    for (const git of [warm, fresh()]) await expect(lastCommitOf(git, t.repo, second, 'kho/a.txt')).rejects.toBeInstanceOf(RepoObjectError);
    putLoose(t.objects, old, 'tree', real);
    raw(t.repo, ['checkout', '-q', '-b', 'nhánh', first]);
    write(t.repo, { 'b.txt': '1\n' });
    raw(t.repo, ['add', '-A']);
    raw(t.repo, ['commit', '-q', '-m', 'b']);
    raw(t.repo, ['merge', '-q', '-m', 'gộp', second]);
    expect(await lastCommitOf(fresh(), t.repo, t.oid('HEAD'), 'kho/a.txt')).toMatchObject({ sha: second });
    raw(t.repo, ['rm', '-q', 'kho/a.txt']);
    raw(t.repo, ['commit', '-q', '-m', 'xoá']);
    expect(await lastCommitOf(fresh(), t.repo, t.oid('HEAD'), 'kho/a.txt')).toMatchObject({ sha: t.oid('HEAD') });
  });
});

describe('commitOf: file ref hỏng', { timeout: 60_000 }, () => {
  it('ref vừa được tạo giữa hai lần hỏi → đọc lại, ra commit; lần nào cũng không đọc được → ném', async () => {
    const t = await repoOf({ 'a.txt': '1\n' });
    const ref = 'refs/remotes/origin/mới';
    let asked = 0;
    const late: typeof t.git = { ...t.git, run: async (cwd, args, o) => {
      const res = await t.git.run(cwd, args, o);
      if (args[0] === 'show-ref' && asked++ === 0) raw(t.repo, ['update-ref', ref, t.sha]);
      return res;
    } };
    expect(await commitOf(late, t.repo, ref)).toBe(t.sha);
    const never: typeof t.git = { ...t.git, run: async (cwd, args, o) => {
      const res = await t.git.run(cwd, args, o);
      return args.includes('--hash') || args[0] === 'for-each-ref' ? { ...res, exitCode: 1, stdout: '' } : res;
    } };
    await expect(commitOf(never, t.repo, ref)).rejects.toBeInstanceOf(RepoObjectError);
  });

  it('INV-21: ref rỗng, toàn byte 0, rác, cụt → ném; ref không có, thư mục, symref tới ref không có → null', async () => {
    const t = await repoOf({ 'a.txt': '1\n' });
    raw(t.repo, ['update-ref', 'refs/remotes/origin/main', t.sha]);
    const file = (ref: string): string => path.join(t.repo, '.git', ref);
    const bad = ['', '\0'.repeat(41), 'xyz\n', t.sha.slice(0, 20), `${'0'.repeat(40)}\n`, 'ref: \n'];
    for (const [ref, reads] of [['refs/remotes/origin/main', ['refs/remotes/origin/main', 'refs/remotes/origin/HEAD']], ['refs/heads/main', ['refs/heads/main', 'HEAD']]] as const) {
      raw(t.repo, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);
      const real = fs.readFileSync(file(ref));
      for (const text of bad) {
        fs.writeFileSync(file(ref), text);
        for (const name of reads) await expect(commitOf(t.git, t.repo, name), `${name} ${JSON.stringify(text)}`).rejects.toBeInstanceOf(RepoObjectError);
      }
      fs.writeFileSync(file(ref), real);
      for (const name of reads) expect(await commitOf(t.git, t.repo, name)).toBe(t.sha);
    }
    raw(t.repo, ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/khong-co']);
    fs.mkdirSync(file('refs/heads/nhóm'));
    for (const name of ['refs/remotes/origin/HEAD', 'refs/remotes/origin/khong-co', 'refs/heads/nhóm', 'refs/heads/nhóm/x', 'refs/heads/main/x', 'refs/heads/a..b']) expect(await commitOf(t.git, t.repo, name), name).toBeNull();
    raw(t.repo, ['pack-refs', '--all']);
    expect(await commitOf(t.git, t.repo, 'refs/heads/main')).toBe(t.sha);
    raw(t.repo, ['checkout', '-q', '--orphan', 'chưa-có']);
    expect(await commitOf(t.git, t.repo, 'HEAD')).toBeNull();
  });
});

it('thư mục rất nhiều file (150 000) → tooLarge, không lỗi', { timeout: 60_000 }, async () => {
  const t = await repoOf({ 'a.txt': '1\n' });
  const blob = Buffer.from(t.oid('HEAD:a.txt'), 'hex');
  const put = (type: 'commit' | 'tree', body: Buffer): string => {
    const oid = objectHash(type, body.toString('latin1'), 40);
    putLoose(t.objects, oid, type, body);
    return oid;
  };
  const many = put('tree', Buffer.concat(Array.from({ length: 150_000 }, (_, i) => Buffer.concat([Buffer.from(`100644 f${String(i).padStart(6, '0')}\0`), blob]))));
  const top = put('tree', Buffer.concat([Buffer.from('40000 kho\0'), Buffer.from(many, 'hex')]));
  const sha = put('commit', Buffer.from(`tree ${top}\nauthor a <a@x> 0 +0000\ncommitter a <a@x> 0 +0000\n\nx\n`));
  expect(await readTreeFiles(fresh(), t.repo, sha, ['kho'], { maxFiles: 5000, maxBytes: 1024 * 1024 })).toEqual({ tooLarge: { files: 150_000, bytes: 300_000 } });
});
