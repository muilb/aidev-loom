// Diff, nội dung và lịch sử cho bước policy đọc theo sha đã chốt: đúng như git trên repo thường, và báo lỗi khi kho git thiếu hay
// hỏng (F08 R8, R11, INV-06; T-08-07).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  RepoObjectError, commitListing, commitsBetween, filePatch, isAncestorOf, parseNumstat, parseRaw, readDiff, showFile, sweepDiffStores, type GitClient,
} from '../src/index.ts';
import { DIFF_FILE_BYTES, STALE_STORE_MS, sameChanges } from '../src/proven-diff.ts';
import { objectHash } from '../src/tree-hash.ts';
import { initRepo, makeKit, tmp, write } from './helpers.ts';
import { dropLoose, putLoose, raw, store } from './object-store.ts';
import { rangePatch } from './range-patch.ts';

const { git } = makeKit();
/** Kho tạm mà các lệnh git đã dùng. */
const used = new Set<string>();
/** Client với bộ nhớ trống; `before` chạy trước mỗi lệnh. */
const fresh = (before?: (args: readonly string[]) => void): GitClient => {
  const run: GitClient['run'] = (cwd, args, o) => {
    before?.(args);
    const dir = args.find((a) => a.startsWith('--git-dir='))?.slice('--git-dir='.length);
    if (dir !== undefined) used.add(dir);
    return git.run(cwd, args, o);
  };
  return { run, out: async (cwd, args, o) => (await run(cwd, args, o)).stdout.trim() };
};
/** Kho tạm còn trên đĩa. */
const leftover = (): string[] => {
  expect(used.size).toBeGreaterThan(0);
  return [...used].filter((d) => fs.existsSync(d));
};
const at = (repo: string, rev: string): string => raw(repo, ['rev-parse', rev]).toString().trim();
function commit(repo: string, files: Record<string, string> = {}): string {
  write(repo, files);
  raw(repo, ['add', '-A']);
  raw(repo, ['commit', '-q', '--allow-empty', '-m', 'c']);
  return at(repo, 'HEAD');
}

describe('đúng như git trên repo thường', { timeout: 60_000 }, () => {
  it('readDiff, rangePatch: thêm, sửa, xoá, đổi tên (y hệt và có sửa), mode, đổi loại, file ↔ thư mục, nhị phân, gitlink, tên có dấu và tab', async () => {
    const repo = path.join(tmp('diff '), 'r');
    const long = (s: string): string => Array.from({ length: 30 }, (_, i) => `${s} ${i}\n`).join('');
    const first = await initRepo(git, repo, {
      'cũ/y hệt.ts': long('a'), 'cũ/sửa.ts': long('b'), 'bỏ.ts': 'x\n', 'chạy.sh': 'x\n', 'loại.ts': 'đích', 'thành thư mục': long('c'), 'thư mục/x': 'trong thư mục\n',
      'a.lock': '1\n', 'sâu/a/b/c.ts': '1\n', 'sâu/a.ts': 'giữ\n', 'nối.ts': '1\n',
    });
    for (const f of ['cũ', 'bỏ.ts', 'thành thư mục', 'thư mục']) fs.rmSync(path.join(repo, f), { recursive: true });
    write(repo, {
      'mới/y hệt.ts': long('a'), 'mới/sửa.ts': `${long('b')}thêm\n`, 'thành thư mục/x': long('c'), 'thư mục': '1\n', 'a.lock': '2\n', 'ảnh.bin': '\0\x01', 'sâu/a/b/c.ts': '2\n',
    });
    raw(repo, ['add', '-A']);
    raw(repo, ['update-index', '--chmod=+x', 'chạy.sh']);
    const blob = raw(repo, ['hash-object', '-w', '--stdin'], Buffer.from('tab\n')).toString().trim();
    raw(repo, ['update-index', '--add', '--index-info'], Buffer.from(`120000 ${at(repo, 'HEAD:loại.ts')}\tloại.ts\n160000 ${first}\tnối.ts\n160000 ${first}\tkho con\n`));
    raw(repo, ['-c', 'core.protectNTFS=false', 'update-index', '-z', '--index-info'], Buffer.from(`100644 ${blob}\tcó\ttab\0`));
    raw(repo, ['commit', '-q', '-m', 'c']);
    const second = at(repo, 'HEAD');
    for (const [from, to] of [[first, second], [second, first]] as const) {
      const plain = (mode: string): string => raw(repo, ['diff', mode, '-z', '-M', '--ignore-submodules=none', from, to]).toString();
      const nums = new Map(parseNumstat(plain('--numstat')).map(({ path: p, ...n }) => [p, n]));
      const want = parseRaw(plain('--raw')).map((r) => ({ ...r, ...nums.get(r.path), ...(r.path === 'ảnh.bin' ? { lines: 1 } : {}) }));
      expect(new Set(want.map((r) => r.status))).toEqual(new Set(['A', 'D', 'M', 'R', 'T']));
      expect(await readDiff(fresh(), repo, from, to)).toEqual(want);
      const show = ['mới/sửa.ts', 'cũ/sửa.ts', 'thư mục', 'loại.ts', 'kho con'];
      const patch = raw(repo, ['-c', 'core.quotePath=false', 'diff', '-p', '-M', '--submodule=short', from, to, '--', ...show.map((p) => `:(top,literal)${p}`)]).toString();
      expect(await rangePatch(fresh(), repo, { from, to }, { show, hide: [] })).toBe(patch);
    }
    expect([await readDiff(git, repo, first, first), await rangePatch(git, repo, { from: first, to: first }, { show: ['a.lock'], hide: [] })]).toEqual([[], '']);
    expect(leftover()).toEqual([]);
  });

  it('commitsBetween: merge, nhánh tách từ trước `from`, commit gốc khác, commit rỗng → danh sách và file như git', async () => {
    const repo = path.join(tmp('lịch sử '), 'r');
    const root = await initRepo(git, repo, { 'a.ts': '1\n', 'd/b.ts': '1\n' });
    raw(repo, ['branch', 'xưa']);
    const from = commit(repo, { 'a.ts': '2\n' });
    raw(repo, ['checkout', '-q', 'xưa']);
    commit(repo, { 'xưa.ts': '1\n' });
    raw(repo, ['checkout', '-q', '--orphan', 'gốc-khác']);
    commit(repo, { 'gốc khác.ts': '1\n' });
    raw(repo, ['checkout', '-q', 'main']);
    raw(repo, ['merge', '-q', '--no-ff', '-m', 'm', 'xưa']);
    raw(repo, ['merge', '-q', '-s', 'ours', '--allow-unrelated-histories', '-m', 'm', 'gốc-khác']);
    commit(repo);
    const to = commit(repo, { 'd/b.ts': '2\n' });
    const listed = raw(repo, ['rev-list', '--reverse', `${from}..${to}`]).toString().trim().split('\n');
    expect(listed).toHaveLength(6);
    const files = (sha: string): string[] => [...new Set(raw(repo, ['diff-tree', '--no-commit-id', '-r', '-z', '--name-only', '-m', '--root', sha]).toString().split('\0').filter((f) => f !== ''))];
    expect(await commitsBetween(fresh(), repo, from, to)).toEqual(listed.map((sha) => ({ sha, files: files(sha) })));
    // HEAD lùi về trước, hay đứng yên: không có commit nào.
    expect([await commitsBetween(git, repo, to, root), await commitsBetween(git, repo, to, to)]).toEqual([[], []]);
  });

  it('repo sha-256', async () => {
    const repo = path.join(tmp('diff 256 '), 'r');
    fs.mkdirSync(repo);
    raw(repo, ['init', '-q', '-b', 'main', '--object-format=sha256']);
    const from = await initRepo(git, repo, { 'a.ts': '1\n' });
    const to = commit(repo, { 'a.ts': '2\n' });
    expect(await readDiff(fresh(), repo, from, to)).toMatchObject([{ status: 'M', path: 'a.ts', added: 1, deleted: 1 }]);
    expect(await commitsBetween(fresh(), repo, from, to)).toEqual([{ sha: to, files: ['a.ts'] }]);
  });
});

describe('đếm dòng không phụ thuộc config và thuộc tính của repo', { timeout: 60_000 }, () => {
  it('F08 R9: config hay thuộc tính coi file là nhị phân → vẫn đếm đủ dòng và hiện patch', async () => {
    const repo = path.join(tmp('diff cấu hình '), 'r');
    const from = await initRepo(git, repo, { 'a.js': '1\n', '.gitattributes': '*.js diff=javascript\n' });
    const to = commit(repo, { 'a.js': 'x\n'.repeat(50), '.gitattributes': '* -diff\n' });
    for (const [k, v] of [['core.bigFileThreshold', '1'], ['diff.javascript.binary', 'true'], ['diff.noprefix', 'true']] as const) raw(repo, ['config', k, v]);
    fs.mkdirSync(path.join(repo, '.git', 'info'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.git', 'info', 'attributes'), '* -diff\n');
    // Config và thuộc tính cấp máy cũng vậy.
    const [config, attributes] = [path.join(repo, '..', 'config máy'), path.join(repo, '..', 'thuộc tính máy')];
    fs.writeFileSync(config, '[diff]\n\tnoprefix = true\n');
    fs.writeFileSync(attributes, '* -diff\n');
    const run: GitClient['run'] = (cwd, args, o) => git.run(cwd, ['-c', `core.attributesFile=${attributes}`, ...args], { ...o, env: { GIT_CONFIG_GLOBAL: config, ...o?.env } });
    const machine: GitClient = { run, out: async (cwd, args, o) => (await run(cwd, args, o)).stdout.trim() };
    expect((await readDiff(machine, repo, from, to)).map((e) => [e.path, e.added, e.deleted])).toEqual([['.gitattributes', 1, 1], ['a.js', 50, 1]]);
    const p = await filePatch(machine, repo, { from, to }, { path: 'a.js' }, 10_000);
    expect(p).toMatchObject({ binary: false, truncated: false, patch: expect.stringContaining('+++ b/a.js\n@@') });
  });

  it('F08 R9: nhị phân thật → `lines` theo nội dung hai phía, đổi tên không sửa → 0; quá lớn → null, patch báo bị cắt', async () => {
    const repo = path.join(tmp('diff nhị phân '), 'r');
    const from = await initRepo(git, repo, { 'a.js': '\0\n1\n2', 'cũ.bin': `\0${'z\n'.repeat(20)}`, 'bỏ.bin': '\0\n', 'to.txt': '\0\n' });
    raw(repo, ['mv', 'cũ.bin', 'mới.bin']);
    raw(repo, ['rm', '-q', 'bỏ.bin']);
    const to = commit(repo, { 'a.js': `\0\n${'x\n'.repeat(40)}`, 'to.txt': 'y'.repeat(DIFF_FILE_BYTES + 1) });
    const diff = await readDiff(fresh(), repo, from, to);
    expect(diff.map((e) => [e.path, e.added, e.lines])).toEqual([['a.js', null, 44], ['bỏ.bin', null, 1], ['mới.bin', null, 0], ['to.txt', null, null]]);
    // Mục ghi là file mà trỏ tới một thư mục: không đếm như file.
    const tree = Buffer.concat([Buffer.from('100644 d\0'), Buffer.from(at(repo, 'HEAD^{tree}'), 'hex')]);
    const oid = objectHash('tree', tree.toString('latin1'), 40);
    putLoose(store(repo), oid, 'tree', tree);
    const odd = raw(repo, ['commit-tree', '-m', 'x', oid]).toString().trim();
    expect((await readDiff(fresh(), repo, to, odd)).find((e) => e.path === 'd')).toMatchObject({ added: null, lines: null });
    expect(await filePatch(fresh(), repo, { from, to }, { path: 'to.txt' }, 100)).toEqual({ patch: '', truncated: true, binary: false });
  });

  it('F08 R10: file văn bản mà git coi là nhị phân → patch hiện nội dung, ký tự NUL hiện thành ␀; nhị phân thật vẫn là nhị phân', async () => {
    const repo = path.join(tmp('diff văn bản lạ '), 'r');
    const from = await initRepo(git, repo, { 'z.ts': '1\n' });
    const bytes = (...parts: (string | number[])[]): Buffer => Buffer.concat(parts.map((x) => (typeof x === 'string' ? Buffer.from(x) : Buffer.from(x))));
    const files: Record<string, Buffer> = {
      'a.js': bytes('//', [0], '\nx\n'), 'ghi chú': bytes('ý', [0], '\r\nmột\n'), 'chạy': bytes('#!/bin/sh\n', [0xff, 0], '\nlệnh\n'),
      'ảnh.png': bytes([0x89], 'PNG\r\n', [0x1a, 10, 0, 0xff], '\nlệnh\n'), 'dữ liệu': bytes([0, 0xff, 0xfe], '\nlệnh\n'), '.ẩn': bytes([0, 1, 0xff], 'lệnh\n'),
    };
    for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(repo, name), body);
    const to = commit(repo);
    const show = async (file: string, max = 10_000) => filePatch(fresh(), repo, { from, to }, { path: file }, max);
    expect(await show('a.js')).toEqual({ patch: expect.stringMatching(/\n@@ -0,0 \+1,2 @@\n\+\/\/␀\n\+x\n$/), truncated: false, binary: false });
    expect(await show('ghi chú')).toMatchObject({ patch: expect.stringContaining('+ý␀\r\n+một\n'), binary: false });
    for (const file of ['chạy', '.ẩn']) expect(await show(file)).toMatchObject({ patch: expect.stringContaining('lệnh\n'), binary: false });
    for (const file of ['ảnh.png', 'dữ liệu']) expect(await show(file)).toEqual({ patch: '', truncated: false, binary: true });
    expect(await show('a.js', 20)).toMatchObject({ truncated: true, binary: false });
  });

  it('F08 R9: `lines` đếm mọi kiểu xuống dòng (`\\n`, `\\r\\n`, `\\r`)', async () => {
    const repo = path.join(tmp('diff xuống dòng '), 'r');
    const from = await initRepo(git, repo, { 'a.ts': '1\n' });
    const to = commit(repo, { 'cr.bin': `\0\r${'x\r'.repeat(30)}`, 'crlf.bin': `\0\r\n${'x\r\n'.repeat(30)}`, 'lẫn.bin': '\0\r\n\r\n\n\r\rx' });
    expect((await readDiff(fresh(), repo, from, to)).map((e) => [e.path, e.lines])).toEqual([['cr.bin', 31], ['crlf.bin', 31], ['lẫn.bin', 6]]);
  });

  it('F08 R9: tên file không phải UTF-8 → ném, hai tên không gộp thành một; file đổi mà git trả patch rỗng → ném', async () => {
    const repo = path.join(tmp('diff tên '), 'r');
    const from = await initRepo(git, repo, { 'a.ts': '1\n' });
    const blob = at(repo, 'HEAD:a.ts');
    raw(repo, ['update-index', '-z', '--index-info'], Buffer.from(['\xfe', '\xff'].map((c) => `100644 ${blob}\ta${c}\0`).join(''), 'latin1'));
    raw(repo, ['commit', '-q', '-m', 'c']);
    for (const read of [readDiff, commitsBetween]) await expect(read(fresh(), repo, from, at(repo, 'HEAD'))).rejects.toMatchObject({ reason: 'git_failed', message: expect.stringContaining('UTF-8') });
    raw(repo, ['reset', '-q', '--hard', from]);
    const to = commit(repo, { 'a.ts': '2\n' });
    const silent: GitClient = { ...git, run: async (cwd, args, o) => ({ ...(await git.run(cwd, args, o)), ...(args.includes('-p') ? { stdout: '' } : {}) }) };
    await expect(filePatch(silent, repo, { from, to }, { path: 'a.ts' }, 100)).rejects.toMatchObject({ reason: 'git_failed' });
    expect(await filePatch(silent, repo, { from, to }, { path: 'khác.ts' }, 100)).toEqual({ patch: '', truncated: false, binary: false });
  });
});

it('F08 R11: isAncestorOf theo commit cha ghi trong nội dung, không theo grafts', { timeout: 60_000 }, async () => {
  const repo = path.join(tmp('tổ tiên '), 'r');
  const base = await initRepo(git, repo, { 'a.ts': '1\n' });
  const last = commit(repo, { 'a.ts': '2\n' });
  raw(repo, ['checkout', '-q', '--detach', base]);
  const aside = commit(repo, { 'b.ts': '1\n' });
  const is = (a: string, b: string) => isAncestorOf(fresh(), repo, a, b);
  const want = [true, true, true, false, false, false];
  const all = async () => [await is(base, last), await is(last, last), await is(base, aside), await is(last, aside), await is(last, base), await is(aside, last)];
  expect(await all()).toEqual(want);
  fs.mkdirSync(path.join(repo, '.git', 'info'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.git', 'info', 'grafts'), `${aside} ${last}\n`);
  expect(await is(last, aside)).toBe(false);
  await expect(is('main', aside)).rejects.toThrow(/sha/);
});

describe('kho git thiếu hay hỏng', { timeout: 60_000 }, () => {
  it('INV-06: commit, thư mục hay file của hai phía khác nội dung, thiếu → ném; không thành "không có thay đổi"; trả lại thì đọc được', async () => {
    const repo = path.join(tmp('diff hỏng '), 'r');
    const from = await initRepo(git, repo, { 'k/x.ts': '1\n', 'a.ts': '1\n' });
    const mid = commit(repo, { 'k/x.ts': '2\n' });
    const to = commit(repo, { 'a.ts': '2\n' });
    const objects = store(repo);
    const range = { from, to };
    const reads: Record<string, (g: GitClient) => Promise<unknown>> = {
      diff: (g) => readDiff(g, repo, from, to), patch: (g) => rangePatch(g, repo, range, { show: ['k/x.ts'], hide: [] }), file: (g) => filePatch(g, repo, range, { path: 'k/x.ts' }, 1000),
      show: (g) => showFile(g, repo, to, 'k/x.ts'), commits: (g) => commitsBetween(g, repo, from, to), listing: (g) => commitListing(g, repo, from),
    };
    const cases: [string, 'commit' | 'tree' | 'blob', string | null, string[]][] = [
      [`${from}^{tree}`, 'tree', `${to}^{tree}`, ['diff', 'patch', 'commits', 'listing']],
      [`${from}:k`, 'tree', `${to}:k`, ['diff', 'file', 'commits', 'listing']],
      [`${to}:k`, 'tree', `${from}:k`, ['diff', 'show']],
      [`${to}:k/x.ts`, 'blob', `${from}:k/x.ts`, ['diff', 'patch', 'file', 'show']],
      [`${from}:k/x.ts`, 'blob', null, ['diff', 'patch']],
      [to, 'commit', from, ['diff', 'show', 'commits']],
      [mid, 'commit', from, ['commits']],
      [mid, 'commit', null, ['commits']],
    ];
    for (const [rev, type, other, names] of cases) {
      const oid = at(repo, rev);
      const real = raw(repo, ['cat-file', type, oid]);
      const body = other === null ? null : raw(repo, ['cat-file', type, other]);
      if (body === null) dropLoose(objects, oid);
      else putLoose(objects, oid, type, body);
      for (const name of names) await expect(reads[name]?.(fresh()), `${rev} ${name}`).rejects.toMatchObject({ code: 'workspace_error', reason: 'git_failed' });
      putLoose(objects, oid, type, real);
    }
    // Nội dung đổi sau khi đã so cây, ngay trước lúc chép: vẫn không dùng.
    const oid = at(repo, `${to}:k/x.ts`);
    const swap = fresh((args) => {
      if (args.includes('pack-objects')) putLoose(objects, oid, 'blob', Buffer.from('3\n'));
    });
    await expect(readDiff(swap, repo, from, to)).rejects.toBeInstanceOf(RepoObjectError);
    putLoose(objects, oid, 'blob', Buffer.from('2\n'));
    expect(await readDiff(fresh(), repo, from, to)).toHaveLength(2);
    // Danh sách của `git diff` thiếu một file so với hai cây đã kiểm.
    const short: GitClient = { ...git, run: async (cwd, args, o) => {
      const res = await git.run(cwd, args, o);
      return args.includes('--raw') ? { ...res, stdout: res.stdout.slice(res.stdout.indexOf(':', 1)) } : res;
    } };
    await expect(readDiff(short, repo, from, to)).rejects.toBeInstanceOf(RepoObjectError);
    expect(leftover()).toEqual([]);
  });

  it('INV-06: patch không có đủ các file đã đổi được hỏi → ném', async () => {
    const repo = path.join(tmp('diff đủ file '), 'r');
    const from = await initRepo(git, repo, { z: '1\n' });
    const [one, two] = [at(repo, 'HEAD:z'), raw(repo, ['hash-object', '-w', '--stdin'], Buffer.from('2\n')).toString().trim()];
    const entry = (name: string, oid: string): Buffer => Buffer.concat([Buffer.from(`100644 ${name}\0`), Buffer.from(oid, 'hex')]);
    const tree = Buffer.concat([entry('m', one), entry('z', one), entry('s', two)]);
    const oid = objectHash('tree', tree.toString('latin1'), 40);
    putLoose(store(repo), oid, 'tree', tree);
    const to = raw(repo, ['commit-tree', '-m', 'x', oid]).toString().trim();
    for (const read of [
      () => rangePatch(fresh(), repo, { from, to }, { show: ['m', 's'], hide: [] }),
      () => filePatch(fresh(), repo, { from, to }, { path: 's', oldPath: 'm' }, 10_000),
    ]) await expect(read()).rejects.toMatchObject({ code: 'workspace_error', reason: 'git_failed' });
    // Git trả patch thiếu một file trong khi danh sách đủ.
    const half: GitClient = { ...git, run: async (cwd, args, o) => {
      const res = await git.run(cwd, args, o);
      return args.includes('-p') ? { ...res, stdout: res.stdout.slice(0, res.stdout.indexOf('\ndiff --git') + 1) } : res;
    } };
    write(repo, { m: '2\rdiff --git x\n', s: '2\n' });
    raw(repo, ['add', '-A']);
    raw(repo, ['update-index', '--cacheinfo', `120000,${two},z`]);
    raw(repo, ['commit', '-q', '-m', 'c']);
    const both = at(repo, 'HEAD');
    for (const show of [['m', 's'], ['z']]) {
      expect(await rangePatch(fresh(), repo, { from, to: both }, { show, hide: [] })).toContain(`+++ b/${show.at(-1)}\n`);
      await expect(rangePatch(half, repo, { from, to: both }, { show, hide: [] })).rejects.toMatchObject({ reason: 'git_failed' });
    }
  });

  it('INV-06, F08 R11: lịch sử git liệt kê khác với commit cha ghi trong nội dung → ném', async () => {
    const repo = path.join(tmp('lịch sử hỏng '), 'r');
    const from = await initRepo(git, repo, { 'a.ts': '1\n' });
    const mid = commit(repo, { 'a.ts': '2\n' });
    const to = commit(repo, { 'a.ts': '3\n' });
    const list = (change: (shas: string[]) => string[]): GitClient => ({
      ...git, run: async (cwd, args, o) => {
        const res = await git.run(cwd, args, o);
        return args.includes('--reverse') ? { ...res, stdout: change(res.stdout.split('\n').filter((s) => s !== '')).map((s) => `${s}\n`).join('') } : res;
      },
    });
    for (const change of [() => [], (s: string[]) => s.filter((x) => x !== mid), (s: string[]) => s.filter((x) => x !== to), (s: string[]) => [from, ...s]]) {
      await expect(commitsBetween(list(change), repo, from, to)).rejects.toBeInstanceOf(RepoObjectError);
    }
    expect(await commitsBetween(list((s) => s), repo, from, to)).toHaveLength(2);
    fs.writeFileSync(path.join(repo, '.git', 'shallow'), `${to}\n`);
    await expect(commitsBetween(fresh(), repo, from, to)).rejects.toBeInstanceOf(RepoObjectError);
    // Gợi ý về tổ tiên của `from` cũng phải nối được bằng commit cha.
    const hint: GitClient = { ...git, run: async (cwd, args, o) => ({ ...(await git.run(cwd, args, o)), ...(args.includes('--ancestry-path') ? { stdout: `${from}\n` } : {}) }) };
    await expect(commitsBetween(hint, repo, from, to)).rejects.toBeInstanceOf(RepoObjectError);
  });
});

it('sweepDiffStores: chỉ xoá repo tạm cũ đúng mẫu tên, kể cả file chỉ đọc; thư mục mới, tên khác, file, symlink thì giữ', async () => {
  const dir = tmp('dọn repo tạm ');
  const outside = tmp('ngoài ');
  const pack = path.join(dir, 'aidev-diff-Ab12Cd', 'repo', 'objects', 'pack');
  fs.mkdirSync(pack, { recursive: true });
  fs.writeFileSync(path.join(pack, 'pack-1.pack'), 'x');
  fs.chmodSync(path.join(pack, 'pack-1.pack'), 0o444);
  for (const name of ['aidev-diff-Ab12Cde', 'aidev-clean-Ab12Cd']) fs.mkdirSync(path.join(dir, name));
  fs.writeFileSync(path.join(dir, 'aidev-diff-file01'), 'x');
  fs.symlinkSync(outside, path.join(dir, 'aidev-diff-link01'), 'junction');
  const now = Date.now();
  expect(await sweepDiffStores(now + STALE_STORE_MS - 60_000, dir)).toBe(0);
  expect(await sweepDiffStores(now + STALE_STORE_MS + 60_000, dir)).toBe(1);
  expect(fs.readdirSync(dir).sort()).toEqual(['aidev-clean-Ab12Cd', 'aidev-diff-Ab12Cde', 'aidev-diff-file01', 'aidev-diff-link01']);
  expect(fs.existsSync(outside)).toBe(true);
  expect(await sweepDiffStores(now, path.join(dir, 'không có'))).toBe(0);
});

it('sameChanges: thiếu, thừa, khác oid hay mode → false; cặp đổi tên tính là một xoá và một thêm', () => {
  const [a, b] = ['a'.repeat(40), 'b'.repeat(40)];
  const none = '0'.repeat(40);
  const f = (oid: string, mode = '100644') => ({ mode, oid });
  const changes = [{ path: 'cũ', before: f(a), after: null }, { path: 'mới', before: null, after: f(b) }, { path: 'x', before: f(a), after: f(b) }];
  const x = `:100644 100644 ${a} ${b} M\0x\0`;
  const renamed = `:100644 100644 ${a} ${b} R090\0cũ\0mới\0`;
  expect([sameChanges(renamed + x, changes), sameChanges(`:100644 000000 ${a} ${none} D\0cũ\0:000000 100644 ${none} ${b} A\0mới\0${x}`, changes)]).toEqual([true, true]);
  for (const bad of [renamed, renamed + x + x, `${renamed}${x.replace(b, a)}`, `${renamed}${x.replace('100644 1', '100755 1')}`, `${renamed}${x}rác`, renamed.slice(0, -1)]) expect(sameChanges(bad, changes)).toBe(false);
});
