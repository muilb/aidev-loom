import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { uncommittedFiles } from '../src/index.ts';
import { initRepo, makeKit, tmp, write } from './helpers.ts';

describe('adapters/git — file .aidev/ chưa commit so với commit cấu hình (AC-12-13, T-12-17)', () => {
  it('sửa / xoá file theo dõi + file mới chưa theo dõi trong thư mục; ngoài thư mục và file bị ignore không tính', async () => {
    const { git } = makeKit();
    const root = path.join(tmp(), 'repo chưa commit');
    const base = await initRepo(git, root, {
      '.aidev/guards.yaml': 'schema: aidev/guards@1\nguards: []\n', '.aidev/roles.yaml': 'schema: aidev/roles@1\nroles: {}\n',
      '.gitignore': '.aidev/*.local\n', 'src/a.ts': 'x\n',
    });
    expect(await uncommittedFiles(git, root, base, '.aidev')).toEqual([]);
    write(root, { '.aidev/guards.yaml': 'schema: aidev/guards@1\nguards: [x]\n', '.aidev/mới.yaml': 'a: 1\n', '.aidev/b.local': 'x\n', 'src/a.ts': 'y\n' });
    fs.rmSync(path.join(root, '.aidev/roles.yaml'));
    expect(await uncommittedFiles(git, root, base, '.aidev')).toEqual(['.aidev/guards.yaml', '.aidev/mới.yaml', '.aidev/roles.yaml']);
    expect(await uncommittedFiles(git, root, 'f'.repeat(40), '.aidev')).toBeNull();
    expect(await uncommittedFiles(git, root, '--cached', '.aidev')).toBeNull();
  }, 60_000);

  it('đã `git add` cũng là chưa commit; `git add` rồi trả lại như cũ thì không', async () => {
    const { git } = makeKit();
    const root = path.join(tmp(), 'repo add');
    const base = await initRepo(git, root, { '.aidev/a.yaml': 'a\n', '.aidev/b.yaml': 'b\n', 'src/a.ts': 'x\n' });
    write(root, { '.aidev/a.yaml': 'a2\n', '.aidev/b.yaml': 'b2\n', 'src/a.ts': 'y\n' });
    await git.run(root, ['add', '-A']);
    expect(await uncommittedFiles(git, root, base, '.aidev')).toEqual(['.aidev/a.yaml', '.aidev/b.yaml']);
    write(root, { '.aidev/b.yaml': 'b\n' });
    expect(await uncommittedFiles(git, root, base, '.aidev')).toEqual(['.aidev/a.yaml']);
    expect(await uncommittedFiles(git, root, base, '.')).toEqual(['.aidev/a.yaml', 'src/a.ts']);
  }, 60_000);
});
