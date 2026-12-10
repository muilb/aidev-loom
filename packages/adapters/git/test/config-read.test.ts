import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readConfigTree } from '../src/index.ts';
import { initRepo, makeKit, tmp, write } from './helpers.ts';

describe('adapters/git — đọc .aidev/ ở commit cấu hình (F12 R2, 02 §3.9)', () => {
  it('F12 R2: đọc checks.yaml / guards.yaml ở commit chỉ định, không đọc working tree; ref lạ → null', async () => {
    const { git } = makeKit();
    const root = path.join(tmp(), 'repo cấu hình');
    const first = await initRepo(git, root, {
      '.aidev/checks.yaml': 'checks:\n  unit:\n    run: pnpm test\n',
      '.aidev/policy.yaml': 'x: 1\n',
      'README.md': '# r\n',
    });
    write(root, { '.aidev/checks.yaml': 'checks:\n  unit:\n    run: pnpm test:all\n', '.aidev/guards.yaml': 'guards: []\n' });
    await git.run(root, ['add', '-A']);
    await git.run(root, ['commit', '-q', '-m', 'đổi lệnh']);
    write(root, { '.aidev/checks.yaml': 'checks: {}\n' }); // chưa commit — không được đọc

    const atFirst = await readConfigTree(git, root, first);
    expect(atFirst).toEqual({
      sha: first,
      files: ['.aidev/checks.yaml', '.aidev/policy.yaml'],
      texts: [{ path: '.aidev/checks.yaml', text: 'checks:\n  unit:\n    run: pnpm test\n' }],
      tooLarge: [],
    });
    const atHead = await readConfigTree(git, root, 'main');
    expect(atHead?.files).toEqual(['.aidev/checks.yaml', '.aidev/guards.yaml', '.aidev/policy.yaml']);
    expect(atHead?.texts.map((t) => t.text)).toEqual(['checks:\n  unit:\n    run: pnpm test:all\n', 'guards: []\n']);

    expect(await readConfigTree(git, root, 'origin/main')).toBeNull();
    expect(await readConfigTree(git, root, '--output=x')).toBeNull();
  }, 60_000);

  it('F12 R2: file cấu hình quá 64 KB bị bỏ và báo tooLarge', async () => {
    const { git } = makeKit();
    const root = path.join(tmp(), 'repo lớn');
    await initRepo(git, root, { '.aidev/guards.yaml': `# ${'x'.repeat(70 * 1024)}\n` });
    expect(await readConfigTree(git, root, 'HEAD')).toMatchObject({ texts: [], tooLarge: ['.aidev/guards.yaml'] });
  }, 60_000);
});
