// S6 (chậm): `git lfs push` đúng sha khi tắt hook. Chạy: pnpm --filter @aidev/adapter-git test:slow
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeKit, repoWithRemote, tmp, write } from '../helpers.ts';

const win = process.platform === 'win32';
const kit = makeKit();
const lfsVersion = await kit.git.out(tmp(), ['lfs', 'version']).catch(() => '');

async function lfsRepo() {
  const { git, ws } = kit;
  const r = await repoWithRemote(git);
  await git.run(r.repo, ['lfs', 'install', '--local']);
  write(r.repo, { '.gitattributes': '*.psd filter=lfs diff=lfs merge=lfs -text\n' });
  await git.run(r.repo, ['add', '-A']);
  await git.run(r.repo, ['commit', '-q', '-m', 'lfs track']);
  const base = await git.out(r.repo, ['rev-parse', 'HEAD']);
  const wt = path.join(r.root, 'wt lfs');
  await ws.addWorktree({ repo: r.repo, path: wt, branch: 'aidev/s6/lfs', startSha: base });
  return { ...r, wt };
}

const lfsObjects = (remote: string): number => {
  const dir = path.join(remote, 'lfs', 'objects');
  return fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).filter((f) => /[0-9a-f]{64}$/.test(String(f))).length : 0;
};

describe.runIf(win && lfsVersion !== '')('git lfs push khi core.hooksPath rỗng (remote = bare repo cục bộ, lfs-standalone-file)', () => {
  it('AC-10-17: lfs push <sha> trước ref push → clone mới lấy được nội dung thật (không phải con trỏ)', async () => {
    const { git, ws } = kit;
    const { root, remote, wt } = await lfsRepo();
    write(wt, { 'art/thiết kế.psd': 'NỘI-DUNG-THẬT-123' });
    const sha = (await ws.commitAll({ worktree: wt, message: 'psd' })).sha ?? '';
    expect(await git.out(wt, ['cat-file', '-p', `${sha}:art/thiết kế.psd`])).toMatch(/^version https:\/\/git-lfs/);
    await ws.pushChecked({ worktree: wt, remote: 'origin', checkedSha: sha, branch: 'aidev/s6/1-lfs', user: 's6', lfs: true });
    expect(lfsObjects(remote)).toBe(1);
    const clone = path.join(root, 'clone');
    await git.run(root, ['clone', '-q', '-b', 'aidev/s6/1-lfs', remote, clone]);
    expect(fs.readFileSync(path.join(clone, 'art', 'thiết kế.psd'), 'utf8')).toBe('NỘI-DUNG-THẬT-123');
  });

  it('bẫy thứ tự: push ref TRƯỚC rồi lfs push → lfs coi object là "đã có", exit 0 nhưng không đẩy gì', async () => {
    const { git, ws } = kit;
    const { remote, wt } = await lfsRepo();
    write(wt, { 'b.psd': 'B' });
    const sha = (await ws.commitAll({ worktree: wt, message: 'b' })).sha ?? '';
    await git.run(wt, ['push', '-q', '--no-verify', 'origin', `${sha}:refs/heads/aidev/s6/sai-thu-tu`]);
    const res = await git.run(wt, ['lfs', 'push', 'origin', sha]);
    expect(res.exitCode).toBe(0);
    expect(lfsObjects(remote)).toBe(0);
  });

  it('R5 khôi phục: ref đã nằm trên remote mà thiếu object LFS → pushChecked đẩy theo --object-id', async () => {
    const { git, ws } = kit;
    const { root, remote, wt } = await lfsRepo();
    write(wt, { 'c.psd': 'C-THẬT' });
    const sha = (await ws.commitAll({ worktree: wt, message: 'c' })).sha ?? '';
    await git.run(wt, ['push', '-q', '--no-verify', 'origin', `${sha}:refs/heads/aidev/s6/2-khoi-phuc`]);
    expect(lfsObjects(remote)).toBe(0);
    await ws.pushChecked({ worktree: wt, remote: 'origin', checkedSha: sha, branch: 'aidev/s6/2-khoi-phuc', user: 's6', lfs: true });
    expect(lfsObjects(remote)).toBe(1);
    const clone = path.join(root, 'clone khôi phục');
    await git.run(root, ['clone', '-q', '-b', 'aidev/s6/2-khoi-phuc', remote, clone]);
    expect(fs.readFileSync(path.join(clone, 'c.psd'), 'utf8')).toBe('C-THẬT');
  });
});
