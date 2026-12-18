import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  RepoMutex,
  WorkspaceError,
  compareTeamConfig,
  createGitWorkspace,
  listFilesAt,
  listWorkflowFilesAt,
  readFileAt,
  treeHasPath,
  type GitClient,
} from '../src/index.ts';
import { initRepo, makeKit, repoWithRemote, tmp, write } from './helpers.ts';

/** GitClient đếm số lần `git fetch`. */
function counting(git: GitClient): { git: GitClient; fetches: () => number } {
  let n = 0;
  return {
    git: {
      run: (cwd, args, opts) => {
        if (args[0] === 'fetch') n++;
        return git.run(cwd, args, opts);
      },
      out: (cwd, args, opts) => git.out(cwd, args, opts),
    },
    fetches: () => n,
  };
}

/** Repo đã đẩy `main` lên origin; một bản clone khác đẩy thêm `ahead` commit → `main` local cũ hơn origin. */
async function teamAhead(git: GitClient, ahead: number, files?: Record<string, string>) {
  const r = await repoWithRemote(git, files);
  await git.run(r.repo, ['push', '-q', 'origin', 'main']);
  const other = path.join(r.root, 'bản nhóm');
  await git.run(r.root, ['clone', '-q', '-b', 'main', r.remote, other]);
  await git.run(other, ['config', 'user.name', 'Team']);
  await git.run(other, ['config', 'user.email', 'team@example.invalid']);
  for (let i = 0; i < ahead; i++) {
    write(other, { [`team-${i}.txt`]: `${i}\n` });
    await git.run(other, ['add', '-A']);
    await git.run(other, ['commit', '-q', '-m', `team ${i}`]);
  }
  await git.run(other, ['push', '-q', 'origin', 'main']);
  return { ...r, other, teamTip: await git.out(other, ['rev-parse', 'HEAD']) };
}

const reason = async (p: Promise<unknown>): Promise<string> => {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(WorkspaceError);
  return (e as WorkspaceError).reason;
};

describe('adapters/git — fetch + base (F10 R1, R1c)', () => {
  it('AC-10-15: main local cũ hơn origin/main 5 commit → base mặc định là origin/main sau fetch; base local → main local', async () => {
    const { git } = makeKit();
    const t = await teamAhead(git, 5);
    const ws = createGitWorkspace({ git, now: () => 1_700_000_000_000 });

    const remote = await ws.resolveBase({ repo: t.repo, baseBranch: 'main', mode: 'remote' });
    expect(remote).toEqual({ baseSha: t.teamTip, baseRef: 'origin/main', fetchedAt: 1_700_000_000_000, stale: false });
    expect(await git.out(t.repo, ['rev-list', '--count', `${t.base}..${t.teamTip}`])).toBe('5');

    const local = await ws.resolveBase({ repo: t.repo, baseBranch: 'main', mode: 'local' });
    expect(local).toEqual({ baseSha: t.base, baseRef: 'main', stale: false });
  }, 120_000);

  it('AC-10-18: mất mạng → dùng origin/main đã có, stale + fetch lần cuối; 3 session trong 60 s → một lần fetch', async () => {
    const { git: raw } = makeKit();
    const t = await teamAhead(raw, 1);
    const { git, fetches } = counting(raw);
    let now = 1_000_000;
    const ws = createGitWorkspace({ git, now: () => now });

    const three = await Promise.all(
      [1, 2, 3].map(() => ws.resolveBase({ repo: t.repo, baseBranch: 'main', mode: 'remote' })),
    );
    expect(fetches()).toBe(1);
    for (const b of three) expect(b).toEqual({ baseSha: t.teamTip, baseRef: 'origin/main', fetchedAt: 1_000_000, stale: false });

    now += 30_000; // vẫn trong 60 s → không fetch lại
    await ws.resolveBase({ repo: t.repo, baseBranch: 'main', mode: 'remote' });
    expect(fetches()).toBe(1);

    await raw.run(t.repo, ['remote', 'set-url', 'origin', path.join(t.root, 'không còn mạng.git')]);
    now += 31_000; // quá 60 s → fetch mới, lần này lỗi
    const offline = await ws.resolveBase({ repo: t.repo, baseBranch: 'main', mode: 'remote' });
    expect(fetches()).toBe(2);
    expect(offline).toEqual({ baseSha: t.teamTip, baseRef: 'origin/main', fetchedAt: 1_000_000, stale: true });
  }, 120_000);

  it('R1c: lỗi không được gộp — fetch lỗi rồi gọi lại trong 60 s → fetch lại; một session huỷ không làm hỏng session khác', async () => {
    const { git: raw } = makeKit();
    const t = await teamAhead(raw, 1);
    const { git, fetches } = counting(raw);
    let now = 5_000_000;
    const ws = createGitWorkspace({ git, now: () => now });

    await raw.run(t.repo, ['remote', 'set-url', 'origin', path.join(t.root, 'không còn mạng.git')]);
    const offline = await ws.resolveBase({ repo: t.repo, baseBranch: 'main', mode: 'remote' });
    expect(offline).toEqual({ baseSha: t.base, baseRef: 'origin/main', stale: true });
    expect(fetches()).toBe(1);

    await raw.run(t.repo, ['remote', 'set-url', 'origin', t.remote]);
    now += 10_000; // vẫn trong 60 s nhưng lần trước lỗi → fetch thật lần nữa
    expect(await ws.resolveBase({ repo: t.repo, baseBranch: 'main', mode: 'remote' })).toEqual({
      baseSha: t.teamTip,
      baseRef: 'origin/main',
      fetchedAt: 5_010_000,
      stale: false,
    });
    expect(fetches()).toBe(2);

    // Session A huỷ ngay khi bắt đầu; B cùng lúc vẫn nhận kết quả fetch tốt, chỉ một lần fetch.
    now += 61_000;
    const ac = new AbortController();
    const a = ws.resolveBase({ repo: t.repo, baseBranch: 'main', mode: 'remote', signal: ac.signal });
    ac.abort();
    const b = ws.resolveBase({ repo: t.repo, baseBranch: 'main', mode: 'remote' });
    expect(await a).toMatchObject({ baseSha: t.teamTip, baseRef: 'origin/main', stale: true }); // A huỷ → origin/main đã có
    expect(await b).toEqual({ baseSha: t.teamTip, baseRef: 'origin/main', fetchedAt: 5_071_000, stale: false });
    expect(fetches()).toBe(3);
  }, 120_000);

  it('R1c: chưa từng fetch được → fetch_failed (gợi ý base local); không có remote → base local', async () => {
    const { git } = makeKit();
    const r = await repoWithRemote(git); // remote rỗng: origin không có main
    const ws = createGitWorkspace({ git });
    expect(await reason(ws.resolveBase({ repo: r.repo, baseBranch: 'main', mode: 'remote' }))).toBe('fetch_failed');
    await git.run(r.repo, ['remote', 'set-url', 'origin', path.join(r.root, 'không có.git')]);
    expect(await reason(ws.resolveBase({ repo: r.repo, baseBranch: 'main', mode: 'remote' }))).toBe('fetch_failed');

    const solo = path.join(tmp(), 'repo không remote');
    const sha = await initRepo(git, solo);
    expect(await ws.resolveBase({ repo: solo, baseBranch: 'main', mode: 'remote' })).toEqual({ baseSha: sha, baseRef: 'main', stale: false });
    expect(await reason(ws.resolveBase({ repo: solo, baseBranch: 'khong-co', mode: 'local' }))).toBe('git_failed');
    expect(await reason(ws.resolveBase({ repo: solo, baseBranch: '--upload-pack=x', mode: 'remote' }))).toBe('git_failed');
  }, 120_000);

  it('R1 fork: base là commit nguồn, không fetch; sha lạ → lỗi', async () => {
    const { git: raw } = makeKit();
    const t = await teamAhead(raw, 1);
    const { git, fetches } = counting(raw);
    const ws = createGitWorkspace({ git });
    expect(await ws.resolveBase({ repo: t.repo, baseBranch: 'main', mode: { forkSha: t.base } })).toEqual({
      baseSha: t.base,
      baseRef: 'origin/main',
      stale: false,
    });
    expect(fetches()).toBe(0);
    expect(await reason(ws.resolveBase({ repo: t.repo, baseBranch: 'main', mode: { forkSha: 'f'.repeat(40) } }))).toBe('git_failed');
    expect(await reason(ws.resolveBase({ repo: t.repo, baseBranch: 'main', mode: { forkSha: 'HEAD' } }))).toBe('git_failed');
  }, 120_000);

  it('02 §14.1: fetch chạy trong khoá repo — chờ khi khoá đang bị giữ', async () => {
    const { git: raw } = makeKit();
    const t = await teamAhead(raw, 1);
    const { git, fetches } = counting(raw);
    const mutex = new RepoMutex();
    const ws = createGitWorkspace({ git, mutex });
    let release = (): void => undefined;
    const held = mutex.run(await ws.repoKey(t.repo), () => new Promise<void>((res) => (release = res)));
    const pending = ws.resolveBase({ repo: t.repo, baseBranch: 'main', mode: 'remote' });
    await new Promise((res) => setTimeout(res, 300));
    expect(fetches()).toBe(0);
    release();
    await held;
    expect((await pending).baseSha).toBe(t.teamTip);
    expect(fetches()).toBe(1);
  }, 120_000);
});

describe('adapters/git — đọc ở commit cấu hình và so bản nhóm (02 §3.9)', () => {
  it('liệt kê / đọc file ở một commit, không đọc working tree; thiếu → null; quá giới hạn → tooLarge', async () => {
    const { git } = makeKit();
    const root = path.join(tmp(), 'repo đọc');
    const sha = await initRepo(git, root, {
      '.aidev/workflows/a.yaml': 'id: a\n',
      '.aidev/workflows/b.yaml': 'id: b\n',
      'CLAUDE.md': '# x\n',
    });
    write(root, { '.aidev/workflows/c.yaml': 'id: c\n', 'CLAUDE.md': '# sửa chưa commit\n' });
    expect(await listFilesAt(git, root, sha, '.aidev/workflows')).toEqual(['.aidev/workflows/a.yaml', '.aidev/workflows/b.yaml']);
    expect(await listFilesAt(git, root, sha, '.aidev', 1)).toEqual(['.aidev/workflows/a.yaml']);
    expect(await readFileAt(git, root, sha, 'CLAUDE.md')).toEqual({ text: '# x\n' });
    expect(await readFileAt(git, root, sha, '.aidev/workflows/c.yaml')).toBeNull();
    expect(await readFileAt(git, root, sha, '.aidev/workflows')).toBeNull();
    expect(await readFileAt(git, root, sha, 'CLAUDE.md', 2)).toEqual({ tooLarge: true, size: 4 });

    // treeHasPath chỉ đọc tree: blob mất khỏi .git/objects → readFileAt null nhưng mục vẫn có trong tree.
    expect(await treeHasPath(git, root, sha, 'CLAUDE.md')).toBe(true);
    expect(await treeHasPath(git, root, sha, '.aidev/workflows/c.yaml')).toBe(false);
    const blob = (await git.run(root, ['rev-parse', `${sha}:CLAUDE.md`])).stdout.trim();
    const obj = path.join(root, '.git', 'objects', blob.slice(0, 2), blob.slice(2));
    fs.chmodSync(obj, 0o644); // git để object chỉ đọc; Windows không xoá được file chỉ đọc
    fs.rmSync(obj);
    expect(await readFileAt(git, root, sha, 'CLAUDE.md')).toBeNull();
    expect(await treeHasPath(git, root, sha, 'CLAUDE.md')).toBe(true);

    // sha phải đầy đủ: ref, sha ngắn hay chuỗi bắt đầu bằng `-` không được đưa vào argv của git.
    for (const bad of ['--output=x', 'HEAD', sha.slice(0, 12)]) {
      await expect(treeHasPath(git, root, bad, 'CLAUDE.md')).rejects.toBeInstanceOf(WorkspaceError);
      await expect(listFilesAt(git, root, bad, '.aidev')).rejects.toBeInstanceOf(WorkspaceError);
      await expect(listWorkflowFilesAt(git, root, bad)).rejects.toBeInstanceOf(WorkspaceError);
      await expect(readFileAt(git, root, bad, 'CLAUDE.md')).rejects.toBeInstanceOf(WorkspaceError);
    }
  }, 60_000);

  it('cấu hình khác bản nhóm: so .aidev/ của commit cấu hình với origin/<base>; không có remote → không có bản nhóm', async () => {
    const { git } = makeKit();
    const t = await teamAhead(git, 1, { '.aidev/checks.yaml': 'checks: {}\n', 'README.md': '# r\n' });
    const ws = createGitWorkspace({ git });
    const { baseSha } = await ws.resolveBase({ repo: t.repo, baseBranch: 'main', mode: 'remote' });

    expect(await compareTeamConfig(git, { repo: t.repo, baseBranch: 'main', configSha: baseSha })).toEqual({ teamSha: baseSha, differs: false });
    // main local cũ hơn nhưng .aidev/ giống bản nhóm → không gắn nhãn
    expect(await compareTeamConfig(git, { repo: t.repo, baseBranch: 'main', configSha: t.base })).toEqual({ teamSha: baseSha, differs: false });

    write(t.repo, { '.aidev/checks.yaml': 'checks:\n  unit: { run: npm test }\n' });
    await git.run(t.repo, ['add', '-A']);
    await git.run(t.repo, ['commit', '-q', '-m', 'đổi checks trên máy dev']);
    const mine = await git.out(t.repo, ['rev-parse', 'HEAD']);
    expect(await compareTeamConfig(git, { repo: t.repo, baseBranch: 'main', configSha: mine })).toEqual({ teamSha: baseSha, differs: true });
    await expect(compareTeamConfig(git, { repo: t.repo, baseBranch: 'main', configSha: 'HEAD' })).rejects.toBeInstanceOf(WorkspaceError);
    await expect(compareTeamConfig(git, { repo: t.repo, baseBranch: 'main', configSha: '--output=x' })).rejects.toBeInstanceOf(WorkspaceError);
    // Tên base là biểu thức git (review #261): không ghép vào ref.
    for (const bad of ['main~1', 'main^', 'main@{1}', 'a..b', '-x']) {
      await expect(compareTeamConfig(git, { repo: t.repo, baseBranch: bad, configSha: mine })).rejects.toBeInstanceOf(WorkspaceError);
    }

    const solo = path.join(tmp(), 'repo không remote');
    const sha = await initRepo(git, solo, { '.aidev/checks.yaml': 'checks: {}\n' });
    expect(await compareTeamConfig(git, { repo: solo, baseBranch: 'main', configSha: sha })).toEqual({ teamSha: null, differs: false });
  }, 120_000);
});
