import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { lastCommitOf } from '../src/index.ts';
import { initRepo, makeKit, tmp, write } from './helpers.ts';

describe('adapters/git — commit gần nhất đổi file (F12 R2b, T-12-15)', () => {
  it('git log -1 tính từ commit chỉ định; commit xoá file vẫn được trả; file không có / ref lạ → null', async () => {
    const { git } = makeKit();
    const root = path.join(tmp(), 'repo lịch sử');
    const first = await initRepo(git, root, { '.aidev/checks.yaml': 'checks: {}\n', '.aidev/guards.yaml': 'guards: []\n' });
    write(root, { '.aidev/checks.yaml': 'checks:\n  unit:\n    run: pnpm test\n' });
    await git.run(root, ['commit', '-q', '-am', 'đổi lệnh']);
    const second = (await git.run(root, ['rev-parse', 'HEAD'])).stdout.trim();
    fs.rmSync(path.join(root, '.aidev/guards.yaml'));
    await git.run(root, ['commit', '-q', '-am', 'bỏ guard']);
    const third = (await git.run(root, ['rev-parse', 'HEAD'])).stdout.trim();

    expect(await lastCommitOf(git, root, third, '.aidev/checks.yaml')).toEqual({ sha: second, author: 'S6 Test <s6@example.invalid>' });
    expect(await lastCommitOf(git, root, first, '.aidev/checks.yaml')).toEqual({ sha: first, author: 'S6 Test <s6@example.invalid>' });
    expect((await lastCommitOf(git, root, third, '.aidev/guards.yaml'))?.sha).toBe(third);
    expect(await lastCommitOf(git, root, third, '.aidev/khong-co.yaml')).toBeNull();
    expect(await lastCommitOf(git, root, 'f'.repeat(40), '.aidev/checks.yaml')).toBeNull();
    expect(await lastCommitOf(git, root, '--all', '.aidev/checks.yaml')).toBeNull();
    // Chỉ nhận sha đầy đủ: tên nhánh, HEAD hay sha rút gọn đều trả null (không để git tự giải ref).
    expect(await lastCommitOf(git, root, 'HEAD', '.aidev/checks.yaml')).toBeNull();
    expect(await lastCommitOf(git, root, third.slice(0, 12), '.aidev/checks.yaml')).toBeNull();
    expect(await lastCommitOf(git, root, third.toUpperCase(), '.aidev/checks.yaml')).toBeNull();
  }, 60_000);

  it('T-05-11 F12 R2d: tên file có ký tự mẫu là đúng file đó, không lấy tác giả của file khác khớp mẫu', async () => {
    const { git } = makeKit();
    const root = path.join(tmp(), 'repo mẫu');
    const first = await initRepo(git, root, { 'w/[ab].md': 'mẫu', 'w/a.md': 'a' });
    write(root, { 'w/a.md': 'a2' });
    await git.run(root, ['commit', '-q', '-am', 'đổi a']);
    const second = await git.out(root, ['rev-parse', 'HEAD']);
    expect((await lastCommitOf(git, root, second, 'w/[ab].md'))?.sha).toBe(first);
    expect((await lastCommitOf(git, root, second, 'w/a.md'))?.sha).toBe(second);
  }, 60_000);
});
