// Đọc cấu hình ở commit đã chốt: mọi object trên đường từ commit tới file phải đúng mã băm (02 §3.9, INV-21; T-10-08).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  GitCommandError, RepoObjectError, aidevDiffers, commitOf, listFilesAt, listWorkflowFilesAt, pathOidAt, readConfigTree, readFileAt, readPathsAt, readTreeFiles, type GitClient,
} from '../src/index.ts';
import { objectHash } from '../src/tree-hash.ts';
import { initRepo, makeKit, tmp, write } from './helpers.ts';
import { dropLoose, looseFile, packOne, putLoose, raw, store, unpack } from './object-store.ts';

const FILES = {
  '.aidev/checks.yaml': 'checks: {}\n', '.aidev/project.yaml': 'schema: aidev/project@1\n', '.aidev/workflows/a.yaml': 'id: a\n', '.aidev/workflows/p.md': 'đọc\r\n',
  '.aidev/memory/x/m.md': 'nhớ\n', 'a.txt': '1\n',
};
/** File cấu hình có lệnh chạy trên máy trong `FILES`: ca hỏng object nào cũng thử từng file. */
const TRUSTED = ['.aidev/checks.yaml', '.aidev/project.yaml'] as const;
const LIMITS = { maxFiles: 100, maxBytes: 1024 * 1024 };
type Format = 'sha1' | 'sha256';

async function repoOf(files: Record<string, string> = FILES, format: Format = 'sha1') {
  const { git } = makeKit();
  const repo = path.join(tmp('object '), 'kho dự án');
  fs.mkdirSync(repo);
  await git.run(repo, ['init', '-q', '-b', 'main', `--object-format=${format}`]);
  const sha = await initRepo(git, repo, files);
  const oid = (rev: string): string => raw(repo, ['rev-parse', rev]).toString().trim();
  return { git, repo, sha, objects: store(repo), oid };
}

/** Client với bộ nhớ trống, đếm lệnh git; `before` chạy trước mỗi lệnh. */
function counted(before?: (args: readonly string[]) => void): { git: GitClient; calls: string[][] } {
  const { git } = makeKit();
  const calls: string[][] = [];
  const note = (args: readonly string[]): void => {
    before?.(args);
    calls.push([...args]);
  };
  return { calls, git: { run: async (cwd, args, o) => (note(args), git.run(cwd, args, o)), out: async (cwd, args, o) => (note(args), git.out(cwd, args, o)) } };
}

/** Mọi hàm đọc, trên client mới. */
const READERS: Record<string, (git: GitClient, repo: string, sha: string) => Promise<unknown>> = {
  readConfigTree: (g, r, s) => readConfigTree(g, r, s),
  readFileAt: (g, r, s) => readFileAt(g, r, s, '.aidev/workflows/a.yaml'),
  listWorkflowFilesAt: (g, r, s) => listWorkflowFilesAt(g, r, s),
  listFilesAt: (g, r, s) => listFilesAt(g, r, s, '.aidev'),
  readTreeFiles: (g, r, s) => readTreeFiles(g, r, s, ['.aidev/workflows'], LIMITS),
  readPathsAt: (g, r, s) => readPathsAt(g, r, s, ['.aidev/workflows/a.yaml'], 100),
  pathOidAt: (g, r, s) => pathOidAt(g, r, s, '.aidev/workflows/a.yaml'),
  aidevDiffers: (g, r, s) => aidevDiffers(g, r, s, raw(r, ['rev-parse', 'refs/heads/khac']).toString().trim()),
};
const PROJECT_READERS: typeof READERS = {
  'readFileAt project.yaml': (g, r, s) => readFileAt(g, r, s, '.aidev/project.yaml'),
  'readTreeFiles project.yaml': (g, r, s) => readTreeFiles(g, r, s, ['.aidev/project.yaml'], LIMITS),
};
/** Object trên đường tới `.aidev/workflows/a.yaml` và `.aidev/project.yaml` → các hàm cần đọc nó. */
const LEVELS: [string, string, 'commit' | 'tree' | 'blob', string[]][] = [
  ['commit', '', 'commit', Object.keys(READERS)],
  ['tree gốc', ':', 'tree', Object.keys(READERS)],
  ['tree .aidev', ':.aidev', 'tree', Object.keys(READERS).filter((r) => r !== 'aidevDiffers')],
  ['tree con', ':.aidev/workflows', 'tree', Object.keys(READERS).filter((r) => r !== 'aidevDiffers')],
  ['blob', ':.aidev/workflows/a.yaml', 'blob', ['readConfigTree', 'readFileAt', 'readTreeFiles', 'readPathsAt']],
  ['blob project.yaml', ':.aidev/project.yaml', 'blob', ['readConfigTree', ...Object.keys(PROJECT_READERS)]],
];

/** Repo có commit thứ hai (`khac`) mà mọi object trên đường tới workflow và `project.yaml` đều khác commit đầu. */
async function pair(format: Format) {
  const t = await repoOf(FILES, format);
  await t.git.run(t.repo, ['checkout', '-q', '-b', 'khac']);
  write(t.repo, { '.aidev/workflows/a.yaml': 'id: b\n', '.aidev/workflows/b.yaml': 'id: c\n', '.aidev/project.yaml': 'schema: aidev/project@1\npr: {}\n' });
  await t.git.run(t.repo, ['add', '-A']);
  await t.git.run(t.repo, ['commit', '-q', '-m', 'khác']);
  return t;
}

const problemOf = async (name: string, repo: string, sha: string): Promise<unknown> => {
  const got = await { ...READERS, ...PROJECT_READERS }[name]?.(makeKit().git, repo, sha).catch((e: unknown) => e);
  // `readPathsAt` trả lỗi theo từng file khi chỉ nội dung file hỏng.
  const one = got instanceof Map ? (got.get('.aidev/workflows/a.yaml') as { error?: unknown }) : undefined;
  return one ? one.error : got;
};

describe('đọc ở commit đã chốt: object phải đúng mã băm', { timeout: 120_000 }, () => {
  it.each([['sha1', 'rời'], ['sha1', 'pack'], ['sha256', 'rời'], ['sha256', 'pack']] as const)('INV-21: %s, object %s: nội dung khác, hỏng hay thiếu ở từng cấp → báo kho git hỏng; trả lại thì đọc được', async (format, form) => {
    const t = await pair(format);
    const whole = await readConfigTree(makeKit().git, t.repo, t.sha);
    expect(whole).toMatchObject({ sha: t.sha, workflows: [{ path: '.aidev/workflows/a.yaml', text: 'id: a\n' }], texts: TRUSTED.map((p) => ({ path: p, text: FILES[p] })) });
    let time = 0;
    for (const [level, at, type, readers] of LEVELS) {
      const oid = t.oid(`${t.sha}${at}`);
      const real = raw(t.repo, ['cat-file', type, oid]);
      const other = raw(t.repo, ['cat-file', type, t.oid(`khac${at}`)]);
      for (const how of form === 'pack' ? ['khác'] : ['khác', 'rác', 'thiếu', 'sai loại']) {
        if (how === 'khác') putLoose(t.objects, oid, type, other);
        else if (how === 'sai loại') putLoose(t.objects, oid, type === 'blob' ? 'tree' : 'blob', real);
        else dropLoose(t.objects, oid);
        if (how === 'rác') fs.writeFileSync(looseFile(t.objects, oid), 'rác');
        if (form === 'pack') packOne(t.repo, t.objects, oid, new Date(Date.UTC(2020, 1, 1 + time++)));
        for (const name of readers) {
          const err = await problemOf(name, t.repo, t.sha);
          expect(err, `${level} ${how}: ${name}`).toBeInstanceOf(RepoObjectError);
          expect((err as Error).message).toMatch(/git fsck --full.*fetch lại.*clone lại/s);
          expect(err).toMatchObject({ code: 'workspace_error', reason: 'git_failed' });
        }
        if (form === 'pack') unpack(t.repo, t.objects);
        putLoose(t.objects, oid, type, real);
      }
    }
    expect(await readConfigTree(makeKit().git, t.repo, t.sha)).toEqual(whole);
  });

  it('INV-21: ref có mà commit của nó khác, hỏng hay thiếu → ném; ref không có, branch chưa có commit → null', async () => {
    const t = await pair('sha1');
    await t.git.run(t.repo, ['checkout', '-q', 'main']);
    await t.git.run(t.repo, ['update-ref', 'refs/remotes/origin/main', t.sha]);
    const real = raw(t.repo, ['cat-file', 'commit', t.sha]);
    const refs = ['refs/heads/main', 'refs/remotes/origin/main', 'HEAD', 'main'];
    const breakers = [
      () => dropLoose(t.objects, t.sha),
      () => putLoose(t.objects, t.sha, 'commit', raw(t.repo, ['cat-file', 'commit', 'khac'])),
      () => putLoose(t.objects, t.sha, 'tag', Buffer.from(`object ${t.oid('khac')}\ntype commit\ntag x\ntagger a <a@x> 0 +0000\n\nx\n`)),
    ];
    for (const spoil of breakers) {
      spoil();
      for (const ref of refs) {
        await expect(commitOf(makeKit().git, t.repo, ref), ref).rejects.toBeInstanceOf(RepoObjectError);
        await expect(readConfigTree(makeKit().git, t.repo, ref), ref).rejects.toBeInstanceOf(RepoObjectError);
      }
      putLoose(t.objects, t.sha, 'commit', real);
    }
    for (const ref of refs) expect(await commitOf(t.git, t.repo, ref)).toBe(t.sha);
    for (const ref of ['refs/heads/khong-co', 'refs/remotes/origin/x', 'khong-co', 'f'.repeat(40)]) expect(await commitOf(t.git, t.repo, ref)).toBeNull();
    await t.git.run(t.repo, ['checkout', '-q', '--orphan', 'trống']);
    expect(await commitOf(t.git, t.repo, 'HEAD')).toBeNull();
    // Sha đầy đủ không có trong kho là thiếu object, không phải "không có cấu hình".
    await expect(readConfigTree(t.git, t.repo, 'f'.repeat(40))).rejects.toBeInstanceOf(RepoObjectError);
  });

  it('phân biệt "commit không có file đó": không có .aidev, không có file, là thư mục, submodule → kết quả thường, không lỗi', async () => {
    const t = await repoOf({ 'a.txt': '1\n' });
    expect(await readConfigTree(t.git, t.repo, 'main')).toEqual({ sha: t.sha, files: [], configFiles: [], texts: [], workflows: [], tooLarge: [], notLoaded: [] });
    expect([await readFileAt(t.git, t.repo, t.sha, '.aidev/checks.yaml'), await readFileAt(t.git, t.repo, t.sha, 'a.txt/x'), await listWorkflowFilesAt(t.git, t.repo, t.sha)]).toEqual([null, null, []]);
    write(t.repo, { '.aidev/checks.yaml/x': 'thư mục\n' });
    await t.git.run(t.repo, ['add', '-A']);
    raw(t.repo, ['update-index', '--add', '--cacheinfo', `160000,${t.sha},.aidev/workflows`]);
    raw(t.repo, ['commit', '-q', '-m', 'x']);
    const sha = t.oid('HEAD');
    expect(await readFileAt(t.git, t.repo, sha, '.aidev/checks.yaml')).toEqual({ notFile: true });
    expect(await readFileAt(t.git, t.repo, sha, '.aidev/workflows')).toEqual({ notFile: true });
    expect(await readConfigTree(t.git, t.repo, sha)).toEqual({ sha, files: ['.aidev/checks.yaml/x', '.aidev/workflows'], configFiles: [{ path: '.aidev/checks.yaml' }], texts: [], workflows: [], tooLarge: [], notLoaded: [] });
  });

  it('đúng byte trong repo: autocrlf, eol, con trỏ LFS, file quyền chạy; tên có dấu, dấu cách', async () => {
    const lfs = 'version https://git-lfs.github.com/spec/v1\noid sha256:0\nsize 1\n';
    const t = await repoOf({ '.gitattributes': '*.yaml text eol=crlf\n*.big filter=lfs -text\n', '.aidev/workflows/việc một.yaml': 'id: v\n', '.aidev/guards.yaml': '\ufeffguards: []\n' });
    for (const [name, body] of [['x.big', lfs], ['nl.md', 'a\\b\r\nc']] as const) {
      const blob = raw(t.repo, ['hash-object', '-w', '--stdin'], Buffer.from(body)).toString().trim();
      raw(t.repo, ['update-index', '--add', '--cacheinfo', `100755,${blob},.aidev/${name}`]);
    }
    raw(t.repo, ['commit', '-q', '-m', 'x']);
    await t.git.run(t.repo, ['config', 'core.autocrlf', 'true']);
    const sha = t.oid('HEAD');
    const text = async (f: string) => readFileAt(t.git, t.repo, sha, f);
    expect([await text('.aidev/x.big'), await text('.aidev/nl.md')]).toEqual([{ text: lfs }, { text: 'a\\b\r\nc' }]);
    expect(await readConfigTree(t.git, t.repo, sha)).toMatchObject({ workflows: [{ path: '.aidev/workflows/việc một.yaml', text: 'id: v\n' }], texts: [{ text: '\ufeffguards: []\n' }] });
  });

  it('INV-21: trần kích thước áp trước khi đọc nội dung; cỡ khai sai thì báo kho hỏng, không phải "quá lớn"', async () => {
    const big = `# ${'x'.repeat(70 * 1024)}\n`;
    const t = await repoOf({ ...FILES, '.aidev/guards.yaml': big });
    const c = counted();
    expect(await readConfigTree(c.git, t.repo, t.sha)).toMatchObject({ tooLarge: ['.aidev/guards.yaml'], texts: TRUSTED.map((p) => ({ path: p })) });
    expect(await readFileAt(c.git, t.repo, t.sha, '.aidev/guards.yaml')).toEqual({ tooLarge: true, size: big.length });
    const limits = { ...LIMITS, maxBytes: 1000 };
    expect(await readTreeFiles(c.git, t.repo, t.sha, ['.aidev'], limits)).toMatchObject({ tooLarge: { files: 6 } });
    expect(await readTreeFiles(c.git, t.repo, t.sha, ['.aidev'], { ...limits, maxFileBytes: 1000 })).toMatchObject({ skipped: [{ path: '.aidev/guards.yaml', kind: 'too_large' }] });
    const large = await repoOf({ ...FILES, '.aidev/project.yaml': big });
    expect(await readConfigTree(large.git, large.repo, large.sha)).toMatchObject({ tooLarge: ['.aidev/project.yaml'], texts: [{ path: '.aidev/checks.yaml' }] });
    const fresh = () => makeKit().git;
    for (const [file, other] of [TRUSTED, [TRUSTED[1], TRUSTED[0]]] as const) {
      const blob = t.oid(`HEAD:${file}`);
      putLoose(t.objects, blob, 'blob', Buffer.from(big));
      for (const read of [
        () => readConfigTree(fresh(), t.repo, t.sha), () => readFileAt(fresh(), t.repo, t.sha, file),
        () => readTreeFiles(fresh(), t.repo, t.sha, ['.aidev'], { ...LIMITS, maxFileBytes: 1000 }), () => readTreeFiles(fresh(), t.repo, t.sha, [file], limits),
      ]) await expect(read(), file).rejects.toBeInstanceOf(RepoObjectError);
      expect((await readPathsAt(fresh(), t.repo, t.sha, [file, other], 100)).get(other)).toMatchObject({ bytes: FILES[other].length });
      expect((await readPathsAt(fresh(), t.repo, t.sha, [file], 100)).get(file)).toMatchObject({ problem: 'missing_blob' });
      putLoose(t.objects, blob, 'blob', Buffer.from(FILES[file]));
    }
  });

  it('INV-21: nội dung đổi giữa lúc hỏi cỡ và lúc đọc → lỗi, không dùng bản đổi', async () => {
    const t = await repoOf();
    for (const file of TRUSTED) {
      const blob = t.oid(`HEAD:${file}`);
      for (const body of ['khác\n', 'x'.repeat(100_000)]) {
        const c = counted((args) => {
          if (args.includes('--batch') && c.calls.some((a) => a.includes('--batch-check'))) putLoose(t.objects, blob, 'blob', Buffer.from(body));
        });
        await expect(readFileAt(c.git, t.repo, t.sha, file), file).rejects.toBeInstanceOf(RepoObjectError);
        putLoose(t.objects, blob, 'blob', Buffer.from(FILES[file]));
      }
    }
  });

  it('INV-21: runner dừng git vì vượt trần đầu ra (như trên Windows) → lỗi kho, không phải lỗi lệnh git', async () => {
    const t = await repoOf();
    const { git } = makeKit();
    const stopped: GitClient = {
      out: git.out,
      run: async (cwd, args, o) => {
        const res = await git.run(cwd, args, o);
        if (!args.includes('--batch')) return res;
        throw new GitCommandError(args, { ...res, outcome: 'output_limit', exitCode: null, truncated: true });
      },
    };
    for (const file of TRUSTED) await expect(readFileAt(stopped, t.repo, t.sha, file), file).rejects.toBeInstanceOf(RepoObjectError);
  });

  it('nhớ theo sha: đọc lại không chạy git, cả khi kho bị đổi sau đó; hai lời gọi cùng lúc đọc một lần; lỗi không nhớ', async () => {
    const t = await repoOf();
    const c = counted();
    const [a, b] = await Promise.all([readConfigTree(c.git, t.repo, t.sha), readConfigTree(c.git, t.repo, t.sha)]);
    expect(b).toEqual(a);
    const n = c.calls.length;
    expect(c.calls.filter((x) => x.includes('--batch')).length).toBeLessThanOrEqual(5);
    for (const file of TRUSTED) {
      const blob = t.oid(`HEAD:${file}`);
      putLoose(t.objects, blob, 'blob', Buffer.from('khác\n'));
      expect(await readConfigTree(c.git, t.repo, t.sha)).toEqual(a);
      expect(c.calls).toHaveLength(n);
      const late = counted();
      await expect(readConfigTree(late.git, t.repo, t.sha), file).rejects.toBeInstanceOf(RepoObjectError);
      putLoose(t.objects, blob, 'blob', Buffer.from(FILES[file]));
      expect(await readConfigTree(late.git, t.repo, t.sha)).toEqual(a);
    }
  });

  it('tree đúng mã băm mà không hợp lệ (hai mục cùng tên, tên có dấu gạch chéo, mục trỏ tới object khác loại) → lỗi', async () => {
    const t = await repoOf();
    const entry = (name: string, oid: string): Buffer => Buffer.concat([Buffer.from(`100644 ${name}\0`), Buffer.from(oid, 'hex')]);
    const [one, two] = [t.oid('HEAD:.aidev/checks.yaml'), t.oid('HEAD:a.txt')];
    const put = (type: 'commit' | 'tree', body: Buffer): string => {
      const oid = objectHash(type, body.toString('latin1'), 40);
      putLoose(t.objects, oid, type, body);
      return oid;
    };
    const trees = [[entry('checks.yaml', one), entry('checks.yaml', two)], [entry('workflows/a.yaml', one)], [entry('checks.yaml', t.oid('HEAD:.aidev'))]].map((inner) => put('tree', Buffer.concat(inner)));
    for (const aidev of [...trees, one]) {
      const top = put('tree', Buffer.concat([Buffer.from('40000 .aidev\0'), Buffer.from(aidev, 'hex')]));
      const sha = put('commit', Buffer.from(`tree ${top}\nauthor a <a@x> 0 +0000\ncommitter a <a@x> 0 +0000\n\nx\n`));
      await expect(readFileAt(makeKit().git, t.repo, sha, '.aidev/checks.yaml')).rejects.toBeInstanceOf(RepoObjectError);
    }
    // Hai mục cùng tên: đọc file khác, liệt kê và đọc cả cây cũng từ chối như nhau.
    const dup = put('tree', Buffer.concat([Buffer.from('40000 .aidev\0'), Buffer.from(trees[0] ?? '', 'hex')]));
    const sha = put('commit', Buffer.from(`tree ${dup}\nauthor a <a@x> 0 +0000\ncommitter a <a@x> 0 +0000\n\nx\n`));
    for (const read of [
      () => readFileAt(makeKit().git, t.repo, sha, '.aidev/khac.yaml'), () => listFilesAt(makeKit().git, t.repo, sha, '.aidev'), () => readConfigTree(makeKit().git, t.repo, sha),
      () => readTreeFiles(makeKit().git, t.repo, sha, ['.aidev'], LIMITS),
    ]) await expect(read()).rejects.toThrow('không hợp lệ');
  });

  it('kho mượn object (alternates), clone nông, clone một phần (object chưa tải thì tải rồi mới kiểm) → đọc đúng', async () => {
    const t = await repoOf();
    await t.git.run(t.repo, ['config', 'uploadpack.allowFilter', 'true']);
    const root = path.dirname(t.repo);
    const url = `file://${t.repo.replace(/\\/g, '/').replace(/^(?!\/)/, '/')}`;
    const whole = await readConfigTree(t.git, t.repo, t.sha);
    for (const [name, args] of Object.entries({ muon: ['--shared', t.repo], nong: ['--depth=1', url], phan: ['--filter=tree:0', url] })) {
      const dir = path.join(root, name);
      execFileSync('git', ['-c', 'protocol.file.allow=always', 'clone', '-q', '--no-checkout', ...args, dir], { cwd: root, stdio: 'pipe' });
      expect(await readConfigTree(makeKit().git, dir, 'refs/remotes/origin/main'), name).toEqual(whole);
    }
    const blob = t.oid('HEAD:.aidev/checks.yaml');
    putLoose(t.objects, blob, 'blob', Buffer.from('khác\n'));
    await expect(readConfigTree(makeKit().git, path.join(root, 'muon'), 'refs/remotes/origin/main')).rejects.toBeInstanceOf(RepoObjectError);
    dropLoose(t.objects, blob);
  });
});
