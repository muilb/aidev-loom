// T-03-12: engine nối `DiffPort` (`adapters/git`) vào `session.diff` (F03 R5) — git thật, DB thật: danh sách file + hunk
// của một file theo `baseSha..HEAD`, đánh dấu đường dẫn bảo vệ so như bước `policy` (không phân biệt hoa thường), git chạy
// qua gitdir đã ghim (không theo file `.git` trong cây), session cũ chưa ghim `gitDir` lấy lại từ repo chính.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { worktreeGitDir } from '@aidev/adapter-git';
import { DEFAULT_POLICY, type WorkspaceInfo } from '@aidev/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultEngineGit, type Engine, startEngine } from '../src/index.ts';
import { tempHome } from './helpers.ts';

const SID = '01JF0000000000000000000D01';
const PID = '01JF0000000000000000000P01';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
const commit = (cwd: string, files: Record<string, string>, msg: string): string => {
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(cwd, f)), { recursive: true });
    fs.writeFileSync(path.join(cwd, f), text);
  }
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-q', '-m', msg);
  return git(cwd, 'rev-parse', 'HEAD');
};

/** File `.git` của worktree bị ẩn trên Windows: mở ghi kiểu `w` bị EPERM, nên cắt rồi ghi `r+` (như `session-git.test.ts`). */
const rewrite = (file: string, text: string) => {
  fs.truncateSync(file, 0);
  fs.writeFileSync(file, text, { flag: 'r+' });
};

const engines: Engine[] = [];
afterEach(() => engines.splice(0).forEach((e) => e.close()));

async function setup(opts: { pinned: boolean }) {
  const repo = path.join(tempHome('aidev diff repo '), 'dự án');
  fs.mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  const base = commit(repo, { 'a.txt': '1\n', 'old.txt': 'cũ\n' }, 'một');
  const home = tempHome('aidev diff home ');
  const g = defaultEngineGit(home, () => {});
  if (!g) throw new Error('không có git');
  // Worktree liên kết như engine tạo (`<common>/worktrees/<tên>`); gitdir đọc từ repo chính.
  const branch = 'aidev/t/1-x';
  const wtPath = path.join(home, 'worktrees', SID);
  git(repo, 'worktree', 'add', '-q', '-b', branch, wtPath, base);
  const wt = { path: fs.realpathSync.native(wtPath), branch, gitDir: await worktreeGitDir(g.git, repo, fs.realpathSync.native(wtPath)) };
  const head = commit(wt.path, { 'a.txt': '1\n2\n', 'Infra/main.tf': 'x\n', 'src/b.ts': 'export {};\n' }, 'hai');
  git(wt.path, 'mv', 'old.txt', 'new.txt');
  git(wt.path, 'commit', '-q', '-m', 'ba');
  const last = git(wt.path, 'rev-parse', 'HEAD');
  const info: WorkspaceInfo = {
    path: wt.path, ...(opts.pinned ? { gitDir: wt.gitDir } : {}), branch: wt.branch, baseSha: base, baseBranch: 'main', baseRef: 'main', lfs: false, submodules: false,
  };
  const engine = startEngine({ aidevHome: home, keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', keyHex: 'ab'.repeat(32) }] }, dbFile: ':memory:', workflowsDir: null, git: g });
  engines.push(engine);
  const { db } = engine.services;
  const wf = { schema: 'aidev/workflow@1', id: 'build', title: 'Build', workspace: 'worktree', steps: [{ id: 'pr', uses: 'git.pr' }] };
  db.prepare("INSERT INTO projects (id, name, path, created_at) VALUES (?, 'p', ?, 0)").run(PID, repo);
  db.prepare(`INSERT INTO workflow_snapshots (hash, workflow_json, policy_json, agents_json, created_at) VALUES ('h1', ?, ?, '{}', 0)`)
    .run(JSON.stringify({ workflow: wf, source: 'built-in' }), JSON.stringify({ slots: { policy: { ...DEFAULT_POLICY, protected_paths: ['infra/**'] } } }));
  db.prepare(`INSERT INTO sessions (id, seq, project_id, workflow_snapshot, title, params_json, state, created_at, updated_at, workspace_json)
    VALUES (?, 1, ?, 'h1', 'x', '{}', 'succeeded', 0, 0, ?)`).run(SID, PID, JSON.stringify(info));
  const diff = async (input: Record<string, unknown> = {}) => {
    const res = await engine.dispatch({ apiVersion: 1, id: 'q', kind: 'query', name: 'session.diff', input: { sessionId: SID, ...input } });
    expect(res).toMatchObject({ ok: true });
    return (res as { output: Record<string, unknown> }).output;
  };
  return { repo, wt, base, head, last, diff };
}

type FileRow = { path: string; oldPath?: string; status: string; added: number | null; deleted: number | null; protected: boolean };

describe('engine nối DiffPort vào session.diff (F03 R5, T-03-12)', () => {
  it('base..HEAD: danh sách file, đổi tên, bảo vệ so như bước policy; hunk của một file; from..to', async () => {
    const s = await setup({ pinned: true });
    const out = await s.diff() as { files: FileRow[]; moreFiles: number };
    const rows = out.files.map((f) => [f.path, f.oldPath ?? null, f.status, f.added, f.deleted, f.protected]).sort((x, y) => String(x[0]).localeCompare(String(y[0])));
    expect(rows).toEqual([
      ['a.txt', null, 'modified', 1, 0, false],
      // `protected_paths: infra/**` khớp `Infra/` như bước `policy` (nocase).
      ['Infra/main.tf', null, 'added', 1, 0, true],
      ['new.txt', 'old.txt', 'renamed', 0, 0, false],
      ['src/b.ts', null, 'added', 1, 0, false],
    ]);
    expect(out.moreFiles).toBe(0);
    const one = await s.diff({ file: 'a.txt' }) as { file: { path: string; hunks: string; truncated: boolean; binary: boolean } };
    expect(one.file).toMatchObject({ path: 'a.txt', truncated: false, binary: false });
    expect(one.file.hunks).toContain('+2');
    // `from..to` tường minh: chỉ commit thứ ba (đổi tên).
    const range = await s.diff({ from: s.head, to: s.last }) as { files: FileRow[] };
    expect(range.files.map((f) => f.path)).toEqual(['new.txt']);
  });

  it('git chạy qua gitdir đã ghim: file `.git` trong cây bị sửa không đổi kết quả', async () => {
    const s = await setup({ pinned: true });
    // Repo giả có lịch sử khác: nếu git theo file `.git` thì HEAD / diff sẽ khác.
    const fake = path.join(tempHome('aidev diff fake '), 'r');
    fs.mkdirSync(fake, { recursive: true });
    git(fake, 'init', '-q', '-b', 'main');
    commit(fake, { 'z.txt': 'z\n' }, 'giả');
    rewrite(path.join(s.wt.path, '.git'), `gitdir: ${path.join(fake, '.git')}\n`);
    const out = await s.diff() as { files: FileRow[] };
    expect(out.files.map((f) => f.path).sort()).toEqual(['Infra/main.tf', 'a.txt', 'new.txt', 'src/b.ts']);
  });

  it('session cũ chưa ghim gitDir: lấy lại từ repo chính, không theo file `.git` trong cây', async () => {
    const s = await setup({ pinned: false });
    rewrite(path.join(s.wt.path, '.git'), 'gitdir: không-có\n');
    const out = await s.diff() as { files: FileRow[] };
    expect(out.files.map((f) => f.path).sort()).toEqual(['Infra/main.tf', 'a.txt', 'new.txt', 'src/b.ts']);
    const one = await s.diff({ file: 'new.txt' }) as { file: { hunks: string } };
    expect(one.file.hunks).toContain('rename from old.txt');
  });
});
