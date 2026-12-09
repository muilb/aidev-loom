import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDefaultGit, type GitClient, type GitWorkspace, type GitWorkspaceOptions } from '../src/index.ts';

/** Thư mục tạm có khoảng trắng + Unicode (NFR-08, AC-10-05). */
export function tmp(prefix = 's6 git thư mục '): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export interface Kit {
  git: GitClient;
  ws: GitWorkspace;
}

/** Submodule trỏ tới đường dẫn cục bộ cần `protocol.file.allow=always` (git ≥ 2.38.1) — chỉ trong test. */
export function makeKit(opts: Omit<GitWorkspaceOptions, 'git'> = {}): Kit {
  const { git, workspace } = createDefaultGit({
    ...opts,
    emptyHooksDir: path.join(tmp('s6 hooks '), 'empty'),
    extraConfig: { 'protocol.file.allow': 'always', 'commit.gpgsign': 'false', 'core.autocrlf': 'false' },
  });
  return { git, ws: workspace };
}

export function write(dir: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
}

/** Repo mới (`main`) có commit đầu; trả sha. */
export async function initRepo(git: GitClient, dir: string, files: Record<string, string> = { 'README.md': '# s6\n' }): Promise<string> {
  fs.mkdirSync(dir, { recursive: true });
  await git.run(dir, ['init', '-q', '-b', 'main']);
  await git.run(dir, ['config', 'user.name', 'S6 Test']);
  await git.run(dir, ['config', 'user.email', 's6@example.invalid']);
  write(dir, files);
  await git.run(dir, ['add', '-A']);
  await git.run(dir, ['commit', '-q', '-m', 'base']);
  return git.out(dir, ['rev-parse', 'HEAD']);
}

/** Repo + bare remote `origin`. */
export async function repoWithRemote(git: GitClient, files?: Record<string, string>): Promise<{ root: string; repo: string; remote: string; base: string }> {
  const root = tmp();
  const repo = path.join(root, 'repo chính');
  const remote = path.join(root, 'remote.git');
  await git.run(root, ['init', '-q', '--bare', remote]);
  const base = await initRepo(git, repo, files);
  await git.run(repo, ['remote', 'add', 'origin', remote]);
  return { root, repo, remote, base };
}
