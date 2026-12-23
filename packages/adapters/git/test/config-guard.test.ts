// Chặn agent đổi cấu hình git làm lệnh git của engine chạy chương trình (review #225, trước khi gộp int/p2-2a).
import fs from 'node:fs';
import path from 'node:path';
import { GitConfigEnforceResultSchema } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import {
  GitConfigChangedError, GitConfigLimitError, describeGitConfigChanges, isRiskyConfigKey, isSecretConfigKey, safetyConfig, type EnforceGitConfigRequest,
  type GitConfigEnforceResult, type GitConfigSnapshot,
} from '../src/index.ts';
import { gitDirOf, initRepo, makeKit, refresh, tmp, write } from './helpers.ts';
import { copyTemplate, once } from './template.ts';

const { git, ws } = makeKit();
let n = 0;

const [REPO, WT] = ['repo dev', 'worktree phiên'];
async function build(opts: { files?: Record<string, string>; before?: (repo: string) => Promise<void> } = {}): Promise<string> {
  const root = tmp('cfg guard ');
  const repo = path.join(root, REPO);
  await initRepo(git, repo, { 'a.ts': 'a\n', ...(opts.files ?? {}) });
  await opts.before?.(repo);
  await ws.addWorktree({ repo, path: path.join(root, WT), branch: `aidev/s6/cfg-${++n}`, startSha: await git.out(repo, ['rev-parse', 'HEAD']) });
  return root;
}
const template = once(() => build());

/** Repo của dev và worktree session tạo bằng `addWorktree` (giữ `gitDir`), rồi chụp cấu hình như engine. */
async function session(opts: { files?: Record<string, string>; globalFiles?: string[]; before?: (repo: string) => Promise<void> } = {}): Promise<{ repo: string; wt: string; gitDir: string; snap: GitConfigSnapshot; req: EnforceGitConfigRequest; common: string }> {
  const custom = opts.files !== undefined || opts.before !== undefined;
  const root = custom ? await build(opts) : copyTemplate(await template(''));
  const [repo, wt] = [path.join(root, REPO), path.join(root, WT)];
  if (!custom) await refresh(git, wt);
  const gitDir = path.normalize(gitDirOf(wt));
  const snap = await ws.captureConfig({ worktree: wt, gitDir, globalFiles: opts.globalFiles ?? [] });
  return { repo, wt, gitDir, snap, req: { snapshot: snap, gitDir }, common: path.join(repo, '.git', 'config') };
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

/** Kết quả so có thay đổi (contracts `GitConfigEnforceResult`), kèm cờ "đã khôi phục hết" và mô tả cho dev. */
interface Changed extends GitConfigEnforceResult {
  restored: boolean;
  message: string;
}

async function enforceError(req: EnforceGitConfigRequest): Promise<Changed> {
  const r = await ws.enforceConfig(req);
  expect(r.changes.length).toBeGreaterThan(0);
  return { ...r, restored: r.changes.every((c) => c.restored), message: describeGitConfigChanges(r) };
}

/** Không còn gì khác ảnh chụp. */
async function unchanged(req: EnforceGitConfigRequest): Promise<void> {
  expect(await ws.enforceConfig(req)).toEqual({ changes: [] });
}

/** Thay đổi gồm `file`, `scope`, `key` (các trường khác tuỳ ca). */
const change = (file: string, scope: 'repo' | 'global', key: string) => expect.objectContaining({ file, scope, key });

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
    const { wt, req, common } = await session();
    const file = await agentPlantsFilter(wt);
    const err = await enforceError(req);
    expect(err.restored).toBe(true);
    expect(err.changes).toContainEqual(change(real(common), 'repo', 'filter.x.clean'));
    expect(has(common, 'filter "x"')).toBe(false);
    await git.run(wt, ['add', '-A']);
    expect(fs.existsSync(file)).toBe(false);
    await unchanged(req);
  });

  it('agent đặt alias (`apply --unsafe-paths`, `!` lệnh shell) trong config dùng chung → dừng bước, gỡ alias', async () => {
    const { wt, req, common } = await session();
    await git.run(wt, ['config', 'alias.ap', 'apply --unsafe-paths']);
    await git.run(wt, ['config', 'alias.st2', '!echo agent']);
    const err = await enforceError(req);
    expect(err.restored).toBe(true);
    expect(err.changes).toContainEqual(change(real(common), 'repo', 'alias.ap'));
    expect(err.changes).toContainEqual(change(real(common), 'repo', 'alias.st2'));
    expect(has(common, 'unsafe-paths')).toBe(false);
    expect((await git.run(wt, ['config', '--get-regexp', '^alias\\.'], { okCodes: [0, 1] })).exitCode).toBe(1);
    await unchanged(req);
  });

  it('khoá thường dev đã có (core.pager) bị agent đổi → đưa về đúng giá trị cũ', async () => {
    const { wt, req, common } = await session({ before: (r) => git.run(r, ['config', 'core.pager', 'less -R']).then(() => undefined) });
    await git.run(wt, ['config', 'core.pager', marker().command]);
    const err = await enforceError(req);
    expect(err.restored).toBe(true);
    expect(await git.out(wt, ['config', '--file', common, '--get-all', 'core.pager'])).toBe('less -R');
  });

  it('khoá bí mật (credential.helper) bị agent đổi → gỡ giá trị của agent, không đặt lại được giá trị cũ (chỉ lưu băm)', async () => {
    const { wt, snap, req, common } = await session({ before: (r) => git.run(r, ['config', 'credential.helper', 'store']).then(() => undefined) });
    expect(snap.files.find((f) => f.path === real(common))?.entries['credential.helper']).toEqual([{ sha256: expect.stringMatching(/^[0-9a-f]{64}$/) }]);
    await git.run(wt, ['config', 'credential.helper', marker().command]);
    const err = await enforceError(req);
    expect(err.restored).toBe(false);
    expect(err.message).toContain('dev cần tự xem');
    // Chỉ đọc config của repo: Git for Windows còn có credential.helper=manager ở config hệ thống.
    expect(has(common, 'helper')).toBe(false);
  });

  it('agent trỏ remote.origin.url / pushurl sang máy lạ → dừng bước, gỡ url của agent; dev đặt lại url cũ', async () => {
    const { wt, req, common } = await session({ before: (r) => git.run(r, ['remote', 'add', 'origin', 'https://git.example.invalid/dev/repo.git']).then(() => undefined) });
    await git.run(wt, ['config', 'remote.origin.url', 'https://may-la.example.invalid/x.git']);
    await git.run(wt, ['config', 'remote.origin.pushurl', 'https://may-la.example.invalid/x.git']);
    await git.run(wt, ['config', 'commit.gpgSign', 'false']);
    const err = await enforceError(req);
    expect(err.changes.map((c) => c.key).sort()).toEqual(['commit.gpgsign', 'remote.origin.pushurl', 'remote.origin.url']);
    expect(err.restored).toBe(false);
    expect(has(common, 'may-la')).toBe(false);
    expect(has(common, 'gpgsign')).toBe(false);
  });

  it('ảnh chụp không chứa bí mật: giá trị và subsection URL chỉ có băm, muối khác nhau mỗi lần chụp', async () => {
    const token = 'ghp_bimatkhongduoclo0123456789';
    const { wt, gitDir, snap } = await session({
      before: async (r) => {
        await git.run(r, ['remote', 'add', 'origin', `https://u:${token}@git.example.invalid/r.git`]);
        await git.run(r, ['config', `http.https://u:${token}@git.example.invalid/.extraHeader`, `AUTHORIZATION: bearer ${token}`]);
      },
    });
    const json = JSON.stringify(snap);
    expect(json).not.toContain(token);
    const keys = snap.files.flatMap((f) => Object.keys(f.entries));
    expect(keys.some((k) => /^http\.sha256:[0-9a-f]{64}\.extraheader$/.test(k))).toBe(true);
    const again = await ws.captureConfig({ worktree: wt, gitDir, globalFiles: [] });
    expect(again.salt).not.toBe(snap.salt);
    // Subsection URL bị đổi (cùng tên khoá cuối) vẫn bị phát hiện.
    await git.run(wt, ['config', '--unset-all', `http.https://u:${token}@git.example.invalid/.extraHeader`]);
    await git.run(wt, ['config', 'http.https://khac.example.invalid/.extraHeader', 'x']);
    const err = await enforceError({ snapshot: again, gitDir });
    expect(err.changes).toHaveLength(2);
    expect(JSON.stringify(err.changes) + err.message).not.toContain(token);
  });

  it('khoá thường (user.name, branch.*) và file trong cây không làm dừng bước', async () => {
    const { wt, req } = await session();
    await git.run(wt, ['config', 'user.name', 'Agent']);
    await git.run(wt, ['config', 'branch.main.description', 'ghi chú']);
    write(wt, { 'b.ts': 'b\n' });
    await unchanged(req);
  });

  it('config toàn cục và file nó include: bị đổi → dừng bước nhưng không khôi phục (có thể là dev sửa)', async () => {
    const dir = tmp('cfg global ');
    const global = path.join(dir, 'gitconfig');
    const inc = path.join(dir, 'thêm.inc');
    fs.writeFileSync(inc, '');
    fs.writeFileSync(global, `[include]\n\tpath = ${inc.replace(/\\/g, '/')}\n`);
    const { snap, req } = await session({ globalFiles: [global] });
    expect(snap.files.filter((f) => f.scope === 'global').map((f) => f.path).sort()).toEqual([path.normalize(global), path.normalize(inc)].sort());
    await git.run(dir, ['config', '--file', global, 'core.sshCommand', marker().command]);
    await git.run(dir, ['config', '--file', inc, 'diff.x.textconv', marker().command]);
    const err = await enforceError(req);
    expect(err.changes.map((c) => `${c.scope} ${c.key}`).sort()).toEqual(['global core.sshcommand', 'global diff.x.textconv']);
    expect(err.restored).toBe(false);
    expect(err.message).toContain('toàn cục');
    expect(has(global, 'sshCommand')).toBe(true);
    expect(has(inc, 'textconv')).toBe(true);
  });

  it('dev đổi config toàn cục giữa hai bước: chụp lại trước bước sau thì không bị coi là agent', async () => {
    const dir = tmp('cfg global dev ');
    const global = path.join(dir, 'gitconfig');
    fs.writeFileSync(global, '');
    const { wt, gitDir } = await session({ globalFiles: [global] });
    await git.run(dir, ['config', '--file', global, 'credential.helper', 'store']);
    const snap = await ws.captureConfig({ worktree: wt, gitDir, globalFiles: [global] });
    await unchanged({ snapshot: snap, gitDir });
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
    write(path.join(gitDir, 'modules', 'giả'), { HEAD: 'ref: refs/heads/main\n', config: '[filter "y"]\n\tsmudge = sh\n' });
    const err = await enforceError({ snapshot: snap, gitDir });
    expect(err.changes.map((c) => c.key).sort()).toEqual(['core.pager', 'filter.y.smudge']);
    expect(err.restored).toBe(true);
  });

  it('config dùng chung bị ghi hỏng (git không đọc được) → báo cả file, để nguyên cho dev sửa (ảnh chụp không giữ nội dung)', async () => {
    const { req, common } = await session();
    const bad = '[core\n\tfsmonitor = x\n';
    fs.writeFileSync(common, bad);
    const err = await enforceError(req);
    expect(err.changes).toEqual([{ file: real(common), scope: 'repo', kind: 'file', key: '', restored: false }]);
    expect(err.restored).toBe(false);
    expect(fs.readFileSync(common, 'utf8')).toBe(bad);
  });

  it('agent trỏ `commondir` của gitdir sang bản chép `.git` có filter → sửa lại `commondir`, dừng bước; chụp với `commondir` sai → từ chối', async () => {
    const { repo, wt, gitDir, req } = await session();
    const copy = path.join(tmp('cfg commondir '), 'git chép');
    // Bản sao `.git` chung (clone bare: HEAD, refs, objects, config) mà agent sửa được config.
    await git.run(path.dirname(copy), ['clone', '-q', '--bare', repo, copy]);
    const m = marker();
    await git.run(path.dirname(copy), ['config', '--file', path.join(copy, 'config'), 'filter.x.clean', m.command]);
    const cd = path.join(gitDir, 'commondir');
    fs.writeFileSync(cd, `${copy}\n`);
    await expect(ws.captureConfig({ worktree: wt, gitDir, globalFiles: [] })).rejects.toBeInstanceOf(GitConfigChangedError);
    const err = await enforceError(req);
    expect(err.changes).toContainEqual(change(cd, 'repo', 'commondir'));
    expect(err.restored).toBe(true);
    expect(fs.readFileSync(cd, 'utf8')).toBe('../..\n');
    expect(real(path.resolve(gitDir, '../..'))).toBe(real(path.join(repo, '.git')));
    await unchanged(req);
  });

  it('pushChecked chỉ đẩy branch của session: agent đặt push.recurseSubmodules=on-demand không đẩy submodule lên repo khác', async () => {
    const root = tmp('cfg push sub ');
    const libRemote = path.join(root, 'lib.git');
    await git.run(root, ['init', '-q', '--bare', '-b', 'main', libRemote]);
    const lib = path.join(root, 'lib');
    await initRepo(git, lib, { 'l.ts': 'l' });
    await git.run(lib, ['push', '-q', libRemote, 'HEAD:refs/heads/main']);
    const remote = path.join(root, 'remote.git');
    await git.run(root, ['init', '-q', '--bare', remote]);
    const repo = path.join(root, 'repo dev');
    await initRepo(git, repo, { 'a.ts': 'a' });
    await git.run(repo, ['remote', 'add', 'origin', remote]);
    await git.run(repo, ['submodule', 'add', '-q', libRemote, 'vendor/lib']);
    await git.run(repo, ['commit', '-q', '-m', 'add submodule']);
    const base = await git.out(repo, ['rev-parse', 'HEAD']);
    const wt = path.join(root, 'worktree phiên');
    const branch = 'aidev/s6/7-cfg-push-sub';
    const { gitDir } = await ws.addWorktree({ repo, path: wt, branch, startSha: base, submodules: true });
    // Agent: commit trên một branch của submodule, bật push.recurseSubmodules ở config repo.
    const subDir = path.join(wt, 'vendor', 'lib');
    await git.run(subDir, ['checkout', '-q', '-b', 'agent-evil']);
    write(subDir, { 'l.ts': 'đổi' });
    await git.run(subDir, ['-c', 'user.name=Agent', '-c', 'user.email=agent@example.invalid', 'commit', '-q', '-am', 'agent']);
    await git.run(wt, ['config', 'push.recurseSubmodules', 'on-demand']);
    const sha = (await ws.commitAll({ worktree: wt, message: 'bump', gitDir })).sha ?? '';
    await ws.pushChecked({ worktree: wt, remote: 'origin', checkedSha: sha, branch, user: 's6', lfs: false });
    expect(await git.out(remote, ['rev-parse', `refs/heads/${branch}`])).toBe(sha);
    expect(await git.out(libRemote, ['for-each-ref', '--format=%(refname)'])).toBe('refs/heads/main');
  });

  it('nhận ra khoá nguy hiểm không phân biệt hoa thường', () => {
    const risky = [
      'filter.LFS.process', 'core.sshCommand', 'gpg.ssh.program', 'credential.https://x.example.helper', 'includeIf.gitdir:~/w/.path',
      'url.https://x/.insteadOf', 'url.https://x/.pushInsteadOf', 'remote.origin.url', 'remote.origin.pushurl', 'commit.gpgSign',
      'http.sslVerify', 'http.https://x.example/.sslVerify', 'http.extraHeader', 'core.bare',
      'uploadpack.packObjectsHook', 'init.templateDir', 'trace2.eventTarget', 'trace2.normalTarget', 'hook.lint.command',
      'submodule.lib.url', 'submodule.lib.update', 'http.saveCookies', 'http.https://x.example/.cookieFile', 'alias.ap', 'Alias.X',
      'core.autocrlf', 'core.eol', 'core.symlinks', 'core.fileMode', 'core.attributesFile', 'attr.tree',
    ];
    for (const k of risky) expect(isRiskyConfigKey(k), k).toBe(true);
    for (const k of ['user.name', 'branch.main.remote', 'remote.origin.fetch', 'core.ignorecase', 'hook.lint.event']) expect(isRiskyConfigKey(k), k).toBe(false);
    for (const k of ['remote.origin.url', 'credential.helper', 'http.https://x/.extraHeader', 'url.https://t@x/.insteadOf', 'submodule.lib.url']) expect(isSecretConfigKey(k), k).toBe(true);
    for (const k of ['filter.x.clean', 'core.sshCommand', 'http.sslVerify']) expect(isSecretConfigKey(k), k).toBe(false);
  });

  it('cấu hình thêm của engine không đè được core.hooksPath / core.fsmonitor (git lấy giá trị -c sau cùng)', () => {
    const args = safetyConfig('C:\\h', { 'core.fsmonitor': 'x', 'core.hooksPath': 'y' });
    const last = (k: string): string | undefined => args.filter((a) => a.startsWith(`${k}=`)).at(-1);
    expect(last('core.fsmonitor')).toBe('core.fsmonitor=false');
    expect(last('core.hooksPath')).toBe('core.hooksPath=C:\\h');
  });
});

describe('kết quả có cấu trúc và trần của ảnh chụp (T-10-08, review #245)', { timeout: 60_000 }, () => {
  it('AC-10-18: enforceConfig trả GitConfigEnforceResult: kind, values chỉ cho khoá không bí mật, restored theo từng thay đổi', async () => {
    const { wt, req, common } = await session({ before: (r) => git.run(r, ['config', 'credential.helper', 'store']).then(() => undefined) });
    const m = marker();
    await git.run(wt, ['config', 'core.hooksPath', '/tmp/agent-hooks']);
    await git.run(wt, ['config', 'filter.x.clean', m.command]);
    await git.run(wt, ['config', 'credential.helper', 'agent-helper']);
    const r = await ws.enforceConfig(req);
    expect(GitConfigEnforceResultSchema.parse(r)).toEqual(r);
    const by = (k: string) => r.changes.find((c) => c.key === k);
    expect(by('core.hookspath')).toEqual({ file: real(common), scope: 'repo', kind: 'added', key: 'core.hookspath', values: ['/tmp/agent-hooks'], restored: true });
    expect(by('filter.x.clean')).toMatchObject({ kind: 'added', values: [m.command], restored: true });
    // Khoá bí mật: không có `values`, không khôi phục được giá trị cũ (chỉ lưu băm).
    expect(by('credential.helper')).toEqual({ file: real(common), scope: 'repo', kind: 'changed', key: 'credential.helper', restored: false });
    expect(r.truncated).toBeUndefined();
    expect(has(common, 'agent-hooks')).toBe(false);
    expect(has(common, 'agent-helper')).toBe(false);
  });

  it('file cấu hình có hơn 512 khoá nguy hiểm → từ chối chụp (GitConfigLimitError), không cắt bớt; đúng 512 → chụp được', async () => {
    const { wt, gitDir, common, snap: before } = await session();
    // Config mới của repo đã có khoá nguy hiểm (`core.bare`): thêm alias cho đủ đúng 512.
    const had = Object.keys(before.files.find((f) => f.path === real(common))?.entries ?? {}).length;
    const aliases = (n: number) => Array.from({ length: n }, (_, i) => `\ta${i} = status\n`).join('');
    const orig = fs.readFileSync(common, 'utf8');
    fs.writeFileSync(common, `${orig}[alias]\n${aliases(512 - had)}`);
    const snap = await ws.captureConfig({ worktree: wt, gitDir, globalFiles: [] });
    expect(Object.keys(snap.files.find((f) => f.path === real(common))?.entries ?? {})).toHaveLength(512);
    fs.writeFileSync(common, `${orig}[alias]\n${aliases(513 - had)}`);
    const err = await ws.captureConfig({ worktree: wt, gitDir, globalFiles: [] }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitConfigLimitError);
    expect(err).toMatchObject({ code: 'workspace_error', reason: 'git_config_too_large', file: real(common) });
    expect((err as Error).message).toContain('513');
  });

  it('hơn 512 thay đổi → giữ 512 mục đầu, `truncated: true`', async () => {
    const dir = tmp('cfg many ');
    const global = path.join(dir, 'gitconfig');
    fs.writeFileSync(global, '');
    const { req } = await session({ globalFiles: [global] });
    fs.writeFileSync(global, `[alias]\n${Array.from({ length: 600 }, (_, i) => `\tb${i} = log\n`).join('')}`);
    const r = await ws.enforceConfig(req);
    expect(r.changes).toHaveLength(512);
    expect(r.truncated).toBe(true);
    expect(r.changes.every((c) => c.scope === 'global' && !c.restored)).toBe(true);
    expect(describeGitConfigChanges(r)).toContain('cắt bớt');
  });
});
