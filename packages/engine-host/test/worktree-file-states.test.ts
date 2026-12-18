// T-06-19: `fileStates` của port worktree — băm nội dung file đổi (so trước / sau lượt agent ra `filesChanged`).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { worktreeFileStates } from '../src/worktrees.ts';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) fs.rmSync(dirs.pop() ?? '', { recursive: true, force: true });
});

describe('engine-host worktreeFileStates (T-06-19)', () => {
  it('băm SHA-256 nội dung, file đã xoá → null; sửa nội dung → băm khác; thư mục → dấu theo loại', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-fs-'));
    dirs.push(root);
    fs.mkdirSync(path.join(root, 'src'));
    fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'một');
    fs.mkdirSync(path.join(root, 'sub'));
    const first = await worktreeFileStates(['src/a.ts', 'gone.ts', 'sub'], root);
    expect(first['src/a.ts']).toMatch(/^[0-9a-f]{64}$/);
    expect(first['gone.ts']).toBeNull();
    expect(first['sub']).toMatch(/^dir:/);
    fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'hai');
    const second = await worktreeFileStates(['src/a.ts'], root);
    expect(second['src/a.ts']).not.toBe(first['src/a.ts']);
    fs.writeFileSync(path.join(root, 'src', 'a.ts'), 'một');
    expect((await worktreeFileStates(['src/a.ts'], root))['src/a.ts']).toBe(first['src/a.ts']);
  });
});
