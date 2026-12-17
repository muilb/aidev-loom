import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createProcessRunner } from '@aidev/adapter-process';
import { WorkspaceError, compareUrl, createGhClient, createGitWorkspace, webUrlOf, type GhClient, type GitClient } from '../src/index.ts';
import { fakeGh, initRepo, makeKit, repoWithRemote, write } from './helpers.ts';

const reason = async (p: Promise<unknown>): Promise<string> => {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(WorkspaceError);
  return (e as WorkspaceError).reason;
};

/** Repo có remote bare, một worktree `aidev/dev/1-x` có commit; đếm số lần `git push`. */
async function setup() {
  const { git: raw } = makeKit();
  let pushes = 0;
  const git: GitClient = {
    run: (cwd, args, opts) => {
      if (args.includes('push')) pushes++;
      return raw.run(cwd, args, opts);
    },
    out: (cwd, args, opts) => raw.out(cwd, args, opts),
  };
  const r = await repoWithRemote(git);
  await git.run(r.repo, ['push', '-q', 'origin', 'main']);
  pushes = 0;
  const ws = createGitWorkspace({ git });
  const wt = path.join(r.root, 'wt dev');
  await ws.addWorktree({ repo: r.repo, path: wt, branch: 'aidev/dev/1-x', startSha: r.base });
  write(wt, { 'a.ts': 'a\n' });
  const sha = (await ws.commitAll({ worktree: wt, message: 'a' })).sha ?? '';
  return { ...r, git, ws, wt, sha, pushes: () => pushes };
}

const remoteRefs = (git: GitClient, remote: string) => git.out(remote, ['for-each-ref', '--format=%(refname)', 'refs/heads/aidev']);

describe('adapters/git — push chỉ trong namespace của dev (F10 R7)', () => {
  it('AC-10-07, AC-10-14: từ chối main / master / develop, namespace khác, thiếu user, sai dạng — kể cả gọi trực tiếp', async () => {
    const t = await setup();
    const push = (branch: string, user?: string) =>
      t.ws.pushChecked({ worktree: t.wt, remote: 'origin', checkedSha: t.sha, branch, lfs: false, ...(user !== undefined ? { user } : {}) });
    for (const b of ['main', 'master', 'develop', 'aidev/b/7-sua-loi', 'aidev/dev', 'aidev/dev/x', 'aidev/dev/1-x/../../main']) {
      expect(await reason(push(b, 'dev'))).toBe('namespace_violation');
    }
    expect(await reason(push('aidev/dev/1-x'))).toBe('namespace_violation');
    expect(await reason(push('aidev/dev/1-x', ''))).toBe('namespace_violation');
    expect(t.pushes()).toBe(0);
    expect(await t.git.out(t.remote, ['rev-parse', 'main'])).toBe(t.base);
    expect(await remoteRefs(t.git, t.remote)).toBe('');

    expect(await push('aidev/dev/7-sua-loi', 'dev')).toEqual({ pushedSha: t.sha });
    expect(await remoteRefs(t.git, t.remote)).toBe('refs/heads/aidev/dev/7-sua-loi');
  }, 120_000);
});

describe('adapters/git — tạo PR (F10 R6)', () => {
  const body = 'Nguồn gốc:\n- workflow implement@abcd1234\n';
  // Ký tự đặc biệt của shell; không có `"` vì `gh` giả trên Windows là `.cmd` (cmd.exe không nhận `"` an toàn).
  const TITLE = "-x Sửa lỗi 'đăng nhập' & <b> | (c)";

  it('gh có label aidev → gh pr create --base --label, body qua stdin; không có label → không gắn', async () => {
    const t = await setup();
    await t.ws.pushChecked({ worktree: t.wt, remote: 'origin', checkedSha: t.sha, branch: 'aidev/dev/1-x', user: 'dev', lfs: false });
    for (const labels of [['bug', 'aidev'], ['aidev-old']]) {
      const fake = fakeGh({ labels, url: 'https://github.example/o/r/pull/12' });
      const gh = createGhClient({ runner: createProcessRunner(), ghPath: fake.ghPath });
      const ws = createGitWorkspace({ git: t.git, gh });
      const res = await ws.createPr({ worktree: t.wt, branch: 'aidev/dev/1-x', user: 'dev', baseBranch: 'main', title: TITLE, body });
      expect(res).toEqual({ kind: 'pr', url: 'https://github.example/o/r/pull/12' });
      const create = fake.calls().find((c) => c.args[0] === 'pr');
      const expected = ['pr', 'create', '--head=aidev/dev/1-x', `--title=${TITLE}`, '--body-file=-', '--base=main'];
      expect(create).toEqual({ args: labels.includes('aidev') ? [...expected, '--label=aidev'] : expected, stdin: body });
    }
  }, 120_000);

  it('base không có trên remote → bỏ --base; gh lỗi + remote không phải URL web → local; không remote → local, không gọi gh', async () => {
    const t = await setup();
    const fake = fakeGh();
    const gh = createGhClient({ runner: createProcessRunner(), ghPath: fake.ghPath });
    const ws = createGitWorkspace({ git: t.git, gh });
    const req = { worktree: t.wt, branch: 'aidev/dev/1-x', user: 'dev', baseBranch: 'release/9', title: 't', body };
    expect(await ws.createPr(req)).toEqual({ kind: 'pr', url: 'https://github.example/o/r/pull/7' });
    expect(fake.calls().find((c) => c.args[0] === 'pr')?.args).not.toContain('--base=release/9');

    const failing = fakeGh({ fail: true });
    const ws2 = createGitWorkspace({ git: t.git, gh: createGhClient({ runner: createProcessRunner(), ghPath: failing.ghPath }) });
    expect(await ws2.createPr({ ...req, baseBranch: 'main' })).toEqual({ kind: 'local' });
    expect(await reason(ws2.createPr({ ...req, branch: 'main' }))).toBe('namespace_violation');
    expect(await reason(ws2.createPr({ ...req, baseBranch: '--upload-pack=x' }))).toBe('git_failed');

    const solo = path.join(t.root, 'repo không remote');
    await initRepo(t.git, solo);
    const lone = fakeGh();
    const ws3 = createGitWorkspace({ git: t.git, gh: createGhClient({ runner: createProcessRunner(), ghPath: lone.ghPath }) });
    expect(await ws3.createPr({ ...req, worktree: solo, baseBranch: 'main' })).toEqual({ kind: 'local' });
    expect(lone.calls()).toEqual([]);

    // `gh` ném lỗi (không chạy được, đối số `.cmd` không an toàn…) → vẫn rơi xuống link compare / local, không ném lỗi.
    const broken: GhClient = { run: () => Promise.reject(new Error('gh hỏng')) };
    expect(await createGitWorkspace({ git: t.git, gh: broken }).createPr({ ...req, baseBranch: 'main' })).toEqual({ kind: 'local' });
  }, 120_000);

  it('F10 R6: chạy lại khi PR đã mở → trả link PR có sẵn; bỏ PR từ fork, PR đã đóng, branch khác', async () => {
    const t = await setup();
    const req = { worktree: t.wt, branch: 'aidev/dev/1-x', user: 'dev', baseBranch: 'main', title: 't', body };
    const run = async (prs: { headRefName: string; state: string; isCrossRepository?: boolean; url?: string }[]) => {
      const fake = fakeGh({ exists: true, prs });
      const gh = createGhClient({ runner: createProcessRunner(), ghPath: fake.ghPath });
      return { res: await createGitWorkspace({ git: t.git, gh }).createPr(req), calls: fake.calls() };
    };
    const own = { headRefName: 'aidev/dev/1-x', state: 'OPEN', url: 'https://github.example/o/r/pull/3' };
    const { res, calls } = await run([{ ...own, url: 'https://github.example/fork/r/pull/9', isCrossRepository: true }, own]);
    expect(res).toEqual({ kind: 'pr', url: 'https://github.example/o/r/pull/3' });
    expect(calls.at(-1)?.args).toEqual([
      'pr', 'list', '--head=aidev/dev/1-x', '--state', 'open', '--limit', '10', '--json', 'url,headRefName,isCrossRepository',
    ]);
    for (const prs of [
      [{ ...own, isCrossRepository: true }],
      [{ ...own, state: 'CLOSED' }],
      [{ ...own, headRefName: 'aidev/dev/2-y' }],
      [{ ...own, url: 'http://github.example/o/r/pull/3' }],
    ]) {
      expect((await run(prs)).res).toEqual({ kind: 'local' });
    }
  }, 120_000);

  it('F10 R6: link compare từ URL remote (https, ssh, có thông tin đăng nhập), không suy được → null', () => {
    expect(webUrlOf('https://github.com/acme/app.git')).toBe('https://github.com/acme/app');
    expect(webUrlOf('https://user:tok@github.com/acme/app')).toBe('https://github.com/acme/app');
    expect(webUrlOf('git@github.com:acme/app.git')).toBe('https://github.com/acme/app');
    expect(webUrlOf('ssh://git@ghe.example.com:22/team/sub/app.git/')).toBe('https://ghe.example.com/team/sub/app');
    expect(webUrlOf('C:\\repos\\remote.git')).toBe(null);
    expect(webUrlOf('http://github.com/acme/app')).toBe(null);
    expect(compareUrl('https://github.com/acme/app', 'main', 'aidev/dev/1-x')).toBe(
      'https://github.com/acme/app/compare/main...aidev/dev/1-x?expand=1',
    );
    expect(compareUrl('https://ghe.example.com/team/app', 'release/9', 'aidev/dev/1-x')).toBe(
      'https://ghe.example.com/team/app/compare/release/9...aidev/dev/1-x?expand=1',
    );
    expect(compareUrl('https://gitlab.com/g/sub/app', 'main', 'aidev/dev/1-x')).toBe(
      'https://gitlab.com/g/sub/app/-/merge_requests/new?merge_request%5Bsource_branch%5D=aidev%2Fdev%2F1-x&merge_request%5Btarget_branch%5D=main',
    );
    expect(compareUrl('https://gitlab.acme.io/g/app', 'main', 'aidev/dev/1-x')).toContain('/-/merge_requests/new?');
    expect(compareUrl('https://bitbucket.org/acme/app', 'main', 'aidev/dev/1-x')).toBe(
      'https://bitbucket.org/acme/app/pull-requests/new?source=aidev%2Fdev%2F1-x&dest=main',
    );
    expect(compareUrl('https://mygitlabber.com/o/app', 'main', 'b')).toBe('https://mygitlabber.com/o/app/compare/main...b?expand=1');
  });
});
