// Chặn agent đổi cấu hình git làm lệnh git của engine chạy chương trình (review #225, trước khi gộp int/p2-2a).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { GitConfigChangedError, isRiskyConfigKey, safetyConfig, type GitConfigSnapshot } from '../src/index.ts';
import { initRepo, makeKit, tmp, write } from './helpers.ts';

const { git, ws } = makeKit();
let n = 0;

/** Repo của dev và worktree session tạo bằng `addWorktree` (giữ `gitDir`), rồi chụp cấu hình như engine. */
async function session(opts: { files?: Record<string, string>; globalFiles?: string[]; before?: (repo: string) => Promise<void> } = {}): Promise<{ repo: string; wt: string; gitDir: string; snap: GitConfigSnapshot; common: string }> {
  const root = tmp('cfg guard ');
  const repo = path.join(root, 'repo dev');
  await initRepo(git, repo, { 'a.ts': 'a\n', ...(opts.files ?? {}) });
  await opts.before?.(repo);
  const base = await git.out(repo, ['rev-parse', 'HEAD']);
  const wt = path.join(root, 'worktree phiên');
  const { gitDir } = await ws.addWorktree({ repo, path: wt, branch: `aidev/s6/cfg-${++n}`, startSha: base });
  const snap = await ws.captureConfig({ worktree: wt, gitDir, globalFiles: opts.globalFiles ?? [] });
  return { repo, wt, gitDir, snap, common: path.join(repo, '.git', 'config') };
}

/** Script đánh dấu: ghi file khi được chạy; làm filter `clean` thì chép stdin ra stdout. */
function marker(): { marker: string; command: string } {
  const dir = tmp('cfg marker ');
  const file = path.join(dir, 'đã chạy.txt').replace(/\\/g, '/');
  const script = path.join(dir, 'filter.sh');
  fs.writeFileSync(script, `#!/bin/sh\necho ran > "${file}"\ncat\n`, { mode: 0o755 });
  return { marker: file, command: `"${script.replace(/\\/g, '/')}"` };
}

/** Việc agent làm được bằng shell trong worktree: đặt filter vào config dùng chung, gắn nó cho a.ts, sửa a.ts. */
async function agentPlantsFilter(wt: string): Promise<string> {
  const m = marker();
  await git.run(wt, ['config', 'filter.x.clean', m.command]);
  write(wt, { '.gitattributes': 'a.ts filter=x\n', 'a.ts': 'agent sửa\n' });
  return m.marker;
}

async function enforceError(snap: GitConfigSnapshot): Promise<GitConfigChangedError> {
  const err = await ws.enforceConfig(snap).catch((e: unknown) => e);
  expect(err).toBeInstanceOf(GitConfigChangedError);
  return err as GitConfigChangedError;
}

/** Đường dẫn như git trả (`TEMP` trên Windows có thể là tên ngắn `RUNNER~1`). */
const real = (p: string): string => path.normalize(fs.realpathSync.native(p));

/** Chuỗi `k` còn trong file cấu hình (không phân biệt hoa thường). */
const has = (file: string, k: string): boolean => fs.readFileSync(file, 'utf8').toLowerCase().includes(k.toLowerCase());

describe('chặn agent đổi cấu hình git dùng chung', { timeout: 60_000 }, () => {
  it('đối chứng: không chặn thì `git add -A` của engine chạy filter agent đặt (lỗ hổng có thật)', async () => {
    const { wt } = await session();
    const file = await agentPlantsFilter(wt);
    await git.run(wt, ['add', '-A']);
    expect(fs.existsSync(file)).toBe(true);
  });

  it('agent đặt filter.x.clean bằng `git config` trong worktree → dừng bước, khôi phục, filter không chạy', async () => {
    const { wt, snap, common } = await session();
    const file = await agentPlantsFilter(wt);
    const err = await enforceError(snap);
    expect(err.code).toBe('git_config_changed');
    expect(err.restored).toBe(true);
    expect(err.changes).toContainEqual({ file: real(common), key: 'filter.x.clean' });
    expect(has(common, 'filter "x"')).toBe(false);
    await git.run(wt, ['add', '-A']);
    expect(fs.existsSync(file)).toBe(false);
    await ws.enforceConfig(snap);
  });

  it('khoá nguy hiểm dev đã có (credential.helper) bị agent đổi → đưa về đúng giá trị cũ', async () => {
    const { wt, snap, common } = await session({ before: (r) => git.run(r, ['config', 'credential.helper', 'store']).then(() => undefined) });
    await git.run(wt, ['config', 'credential.helper', marker().command]);
    await enforceError(snap);
    // Chỉ đọc config của repo: Git for Windows còn có credential.helper=manager ở config hệ thống.
    expect(await git.out(wt, ['config', '--file', common, '--get-all', 'credential.helper'])).toBe('store');
  });

  it('agent trỏ remote.origin.url / pushurl sang máy lạ → dừng bước, url của dev được khôi phục', async () => {
    const { wt, snap, common } = await session({ before: (r) => git.run(r, ['remote', 'add', 'origin', 'https://git.example.invalid/dev/repo.git']).then(() => undefined) });
    await git.run(wt, ['config', 'remote.origin.url', 'https://may-la.example.invalid/x.git']);
    await git.run(wt, ['config', 'remote.origin.pushurl', 'https://may-la.example.invalid/x.git']);
    await git.run(wt, ['config', 'commit.gpgSign', 'false']);
    const err = await enforceError(snap);
    expect(err.changes.map((c) => c.key).sort()).toEqual(['commit.gpgsign', 'remote.origin.pushurl', 'remote.origin.url']);
    expect(await git.out(wt, ['config', '--file', common, '--get-all', 'remote.origin.url'])).toBe('https://git.example.invalid/dev/repo.git');
    expect(has(common, 'pushurl')).toBe(false);
  });

  it('khoá thường (user.name, branch.*) và file trong cây không làm dừng bước', async () => {
    const { wt, snap } = await session();
    await git.run(wt, ['config', 'user.name', 'Agent']);
    await git.run(wt, ['config', 'branch.main.description', 'ghi chú']);
    write(wt, { 'b.ts': 'b\n' });
    await ws.enforceConfig(snap);
  });

  it('file cấu hình toàn cục và file nó include cũng được so', async () => {
    const dir = tmp('cfg global ');
    const global = path.join(dir, 'gitconfig');
    const inc = path.join(dir, 'thêm.inc');
    fs.writeFileSync(inc, '');
    fs.writeFileSync(global, `[include]\n\tpath = ${inc.replace(/\\/g, '/')}\n`);
    const { snap } = await session({ globalFiles: [global] });
    await git.run(dir, ['config', '--file', global, 'core.sshCommand', marker().command]);
    await git.run(dir, ['config', '--file', inc, 'diff.x.textconv', marker().command]);
    const err = await enforceError(snap);
    expect(err.changes.map((c) => c.key).sort()).toEqual(['core.sshcommand', 'diff.x.textconv']);
    expect(has(global, 'sshCommand')).toBe(false);
    expect(has(inc, 'textconv')).toBe(false);
  });

  it('config của submodule đã khởi tạo, và file config mới dưới modules/ của gitdir', async () => {
    const root = tmp('cfg sub ');
    const sub = path.join(root, 'thư viện');
    await initRepo(git, sub, { 'lib.ts': 'x\n' });
    const { wt, gitDir } = await session({
      before: async (r) => {
        await git.run(r, ['submodule', 'add', '-q', sub, 'vendor/lib']);
        await git.run(r, ['commit', '-q', '-m', 'sub']);
      },
    });
    // Chụp lại sau khi khởi tạo submodule (engine chụp sau `submodule update --init`).
    await git.run(wt, ['submodule', 'update', '--init', '-q']);
    const snap = await ws.captureConfig({ worktree: wt, gitDir, globalFiles: [] });
    await git.run(path.join(wt, 'vendor', 'lib'), ['config', 'core.pager', marker().command]);
    write(path.join(gitDir, 'modules', 'giả'), { config: '[filter "y"]\n\tsmudge = sh\n' });
    const err = await enforceError(snap);
    expect(err.changes.map((c) => c.key).sort()).toEqual(['core.pager', 'filter.y.smudge']);
    expect(err.restored).toBe(true);
  });

  it('config dùng chung bị ghi hỏng (git không đọc được) → báo cả file, ghi lại nội dung gốc', async () => {
    const { wt, snap, common } = await session();
    const orig = fs.readFileSync(common);
    fs.writeFileSync(common, '[core\n\tfsmonitor = x\n');
    const err = await enforceError(snap);
    expect(err.changes).toEqual([{ file: real(common), key: '' }]);
    expect(fs.readFileSync(common).equals(orig)).toBe(true);
    await git.run(wt, ['status', '--porcelain']);
  });

  it('nhận ra khoá nguy hiểm không phân biệt hoa thường', () => {
    const risky = [
      'filter.LFS.process', 'core.sshCommand', 'gpg.ssh.program', 'credential.https://x.example.helper', 'includeIf.gitdir:~/w/.path',
      'url.https://x/.insteadOf', 'url.https://x/.pushInsteadOf', 'remote.origin.url', 'remote.origin.pushurl', 'commit.gpgSign',
      'http.sslVerify', 'http.https://x.example/.sslVerify', 'http.extraHeader', 'core.bare',
    ];
    for (const k of risky) expect(isRiskyConfigKey(k), k).toBe(true);
    for (const k of ['user.name', 'branch.main.remote', 'remote.origin.fetch', 'core.autocrlf']) expect(isRiskyConfigKey(k), k).toBe(false);
  });

  it('cấu hình thêm của engine không đè được core.hooksPath / core.fsmonitor (git lấy giá trị -c sau cùng)', () => {
    const args = safetyConfig('C:\\h', { 'core.fsmonitor': 'x', 'core.hooksPath': 'y' });
    const last = (k: string): string | undefined => args.filter((a) => a.startsWith(`${k}=`)).at(-1);
    expect(last('core.fsmonitor')).toBe('core.fsmonitor=false');
    expect(last('core.hooksPath')).toBe('core.hooksPath=C:\\h');
  });
});
