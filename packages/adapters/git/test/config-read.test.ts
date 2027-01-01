import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { listWorkflowFilesAt, readConfigTree } from '../src/index.ts';
import { initRepo, makeKit, tmp, write } from './helpers.ts';

describe('adapters/git — đọc .aidev/ ở commit cấu hình (F12 R2, 02 §3.9)', () => {
  it('F12 R2: đọc checks.yaml / guards.yaml / project.yaml ở commit chỉ định, không đọc working tree; ref lạ → null', async () => {
    const { git } = makeKit();
    const root = path.join(tmp(), 'repo cấu hình');
    const first = await initRepo(git, root, {
      '.aidev/checks.yaml': 'checks:\n  unit:\n    run: pnpm test\n',
      '.aidev/policy.yaml': 'x: 1\n',
      'README.md': '# r\n',
    });
    write(root, { '.aidev/checks.yaml': 'checks:\n  unit:\n    run: pnpm test:all\n', '.aidev/guards.yaml': 'guards: []\n', '.aidev/project.yaml': 'pr: {}\n' });
    await git.run(root, ['add', '-A']);
    await git.run(root, ['commit', '-q', '-m', 'đổi lệnh']);
    write(root, { '.aidev/checks.yaml': 'checks: {}\n' }); // chưa commit — không được đọc

    const atFirst = await readConfigTree(git, root, first);
    expect(atFirst).toEqual({
      sha: first,
      files: ['.aidev/checks.yaml', '.aidev/policy.yaml'],
      texts: [{ path: '.aidev/checks.yaml', text: 'checks:\n  unit:\n    run: pnpm test\n' }],
      workflows: [],
      configFiles: ['checks', 'guards', 'project', 'policy'].map((f) => ({ path: `.aidev/${f}.yaml` })),
      tooLarge: [],
      notLoaded: [],
    });
    const atHead = await readConfigTree(git, root, 'main');
    expect(atHead?.files).toEqual(['.aidev/checks.yaml', '.aidev/guards.yaml', '.aidev/policy.yaml', '.aidev/project.yaml']);
    expect(atHead?.texts.map((t) => t.text)).toEqual(['checks:\n  unit:\n    run: pnpm test:all\n', 'guards: []\n', 'pr: {}\n']);

    expect(await readConfigTree(git, root, 'origin/main')).toBeNull();
    expect(await readConfigTree(git, root, '--output=x')).toBeNull();
  }, 60_000);

  it('F12 R2: file cấu hình quá 64 KB bị bỏ và báo tooLarge', async () => {
    const { git } = makeKit();
    const root = path.join(tmp(), 'repo lớn');
    await initRepo(git, root, { '.aidev/guards.yaml': `# ${'x'.repeat(70 * 1024)}\n` });
    expect(await readConfigTree(git, root, 'HEAD')).toMatchObject({ texts: [], tooLarge: ['.aidev/guards.yaml'] });
  }, 60_000);

  it('AC-05-15, AC-05-36 (engine), F05 R3: đọc workflow .yaml rồi .yml ở commit cấu hình, bỏ file > 64 KB, không đọc working tree', async () => {
    const { git } = makeKit();
    const root = path.join(tmp(), 'repo workflow');
    const big = `# ${'x'.repeat(70 * 1024)}\nid: big\n`;
    const first = await initRepo(git, root, {
      '.aidev/workflows/review.yaml': 'id: review\n',
      '.aidev/workflows/a-fix.yaml': 'id: a-fix\n',
      '.aidev/workflows/big.yaml': big,
      '.aidev/workflows/notes.yml': 'id: yml\n',
      '.aidev/workflows/big.yml': 'id: big\n',
      '.aidev/workflows/HOA.YML': 'id: hoa\n',
      '.aidev/workflows/.yml': 'id: trong\n',
      '.aidev/workflows/sub/deep.yaml': 'id: deep\n',
      '.aidev/workflows/thu-muc.yaml/x.yaml': 'id: dir\n',
      '.aidev/workflows.yaml': 'id: not-in-dir\n',
    });
    // Thay đổi chưa commit (sửa, thêm, xoá) không được đọc.
    write(root, { '.aidev/workflows/review.yaml': 'id: review-edited\n', '.aidev/workflows/new.yaml': 'id: new\n' });
    await git.run(root, ['rm', '-q', '--cached', '.aidev/workflows/a-fix.yaml']);

    const tree = await readConfigTree(git, root, 'HEAD');
    expect(tree?.sha).toBe(first);
    expect(tree?.workflows).toEqual([
      { path: '.aidev/workflows/a-fix.yaml', text: 'id: a-fix\n' },
      { path: '.aidev/workflows/review.yaml', text: 'id: review\n' },
      { path: '.aidev/workflows/notes.yml', text: 'id: yml\n' },
    ]);
    expect(tree?.tooLarge).toEqual(['.aidev/workflows/big.yaml']);
    // AC-05-36: `big.yaml` không đọc được thì `big.yml` cũng không được nạp thay. Thư mục con không phải workflow.
    expect(tree?.notLoaded).toEqual([{ path: '.aidev/workflows/big.yml', why: 'yml_extension' }]);
    expect(tree?.texts).toEqual([]);
  }, 60_000);

  it('AC-05-15 (engine): hơn 500 file dưới .aidev/memory/ không đẩy workflow và checks.yaml ra ngoài', async () => {
    const { git } = makeKit();
    const root = path.join(tmp(), 'repo memory lớn');
    const memory: Record<string, string> = {};
    for (let i = 0; i < 520; i++) memory[`.aidev/memory/m${String(i).padStart(3, '0')}.md`] = `${i}\n`;
    await initRepo(git, root, { ...memory, '.aidev/workflows/review.yaml': 'id: review\n', '.aidev/guards.yaml': 'guards: []\n' });

    const tree = await readConfigTree(git, root, 'HEAD');
    expect(tree?.files).toHaveLength(500);
    expect(tree?.files.includes('.aidev/workflows/review.yaml')).toBe(false);
    expect(tree?.workflows).toEqual([{ path: '.aidev/workflows/review.yaml', text: 'id: review\n' }]);
    expect(tree?.texts).toEqual([{ path: '.aidev/guards.yaml', text: 'guards: []\n' }]);
  }, 60_000);

  it('T-05-59: quá 500 workflow → đọc 500 file đầu theo tên, phần còn lại báo over_limit', async () => {
    const { git } = makeKit();
    const root = path.join(tmp(), 'repo nhieu workflow');
    const name = (i: number) => `.aidev/workflows/w${String(i).padStart(3, '0')}.yaml`;
    await initRepo(git, root, Object.fromEntries(Array.from({ length: 502 }, (_, i) => [name(i), `id: w${i}\n`])));
    const tree = await readConfigTree(git, root, 'HEAD');
    expect(tree?.workflows).toHaveLength(500);
    expect(tree?.notLoaded).toEqual([500, 501].map((i) => ({ path: name(i), why: 'over_limit' })));
  }, 60_000);

  it('F05 R3: symlink trong .aidev/workflows/ (mode 120000) không được đọc như workflow; file chạy được (100755) vẫn đọc', async () => {
    const { git } = makeKit();
    const root = path.join(tmp(), 'repo symlink');
    await initRepo(git, root, { '.aidev/workflows/review.yaml': 'id: review\n', '.aidev/workflows/run.yaml': 'id: run\n' });
    // Tạo symlink bằng index, không cần quyền tạo symlink trên đĩa (Windows).
    const outside = tmp();
    write(outside, { 'link.txt': '../../secret.yaml' });
    const target = await git.out(root, ['hash-object', '-w', path.join(outside, 'link.txt')]);
    await git.run(root, ['update-index', '--add', '--cacheinfo', `120000,${target},.aidev/workflows/link.yaml`]);
    await git.run(root, ['update-index', '--chmod=+x', '.aidev/workflows/run.yaml']);
    await git.run(root, ['commit', '-q', '-m', 'symlink']);
    const head = await git.out(root, ['rev-parse', 'HEAD']);

    expect(await git.out(root, ['ls-tree', 'HEAD', '--', '.aidev/workflows/link.yaml'])).toMatch(/^120000 blob /);
    expect(await listWorkflowFilesAt(git, root, head)).toEqual(['.aidev/workflows/review.yaml', '.aidev/workflows/run.yaml']);
    const tree = await readConfigTree(git, root, 'HEAD');
    expect(tree?.workflows.map((w) => w.path)).toEqual(['.aidev/workflows/review.yaml', '.aidev/workflows/run.yaml']);
  }, 60_000);
});
