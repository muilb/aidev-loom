import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { copyGitDir, once } from './template.ts';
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

/** Tên thiết bị của Windows (`con`, `aux`, `nul.txt`…): không tạo được file hay thư mục mang tên này. */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

export function write(dir: string, files: Record<string, string>): void {
  for (const [rel, content] of Object.entries(files)) {
    if (rel.split('/').some((x) => RESERVED.test(x))) throw new Error(`tên Windows giữ riêng, test sẽ hỏng trên CI: ${rel}`);
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
}

/** Chép thư mục bằng JS: `fs.cpSync` của Node 22 làm worker sập (0xC0000409) trên Windows với đường dẫn Unicode. */
export function copyDir(from: string, to: string): void {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, e.name);
    const dst = path.join(to, e.name);
    if (e.isDirectory()) copyDir(src, dst);
    else fs.copyFileSync(src, dst);
  }
}

const IDENTITY = '[user]\n\tname = S6 Test\n\temail = s6@example.invalid\n';
/** `.git` của một repo `main` vừa `git init`, có sẵn tác giả: chép thay cho `init` và hai lệnh `config` ở mỗi repo. */
const emptyRepo = once(async (_key, git: GitClient) => {
  const dir = tmp('s6 repo rỗng ');
  await git.run(dir, ['init', '-q', '-b', 'main']);
  fs.appendFileSync(path.join(dir, '.git', 'config'), IDENTITY);
  return path.join(dir, '.git');
});

/**
 * Repo mới (`main`) có commit đầu; trả sha. `links`: submodule khai trong commit đó (đường dẫn → repo nguồn và commit ghim), chưa khởi tạo:
 * như bản clone của repo đã `git submodule add`, mà không phải chạy lệnh đó (một script hơn 20 process).
 */
export async function initRepo(git: GitClient, dir: string, files: Record<string, string> = { 'README.md': '# s6\n' }, links: Record<string, { url: string; sha: string }> = {}): Promise<string> {
  const dotGit = path.join(dir, '.git');
  // Ca tự `git init` trước (ví dụ repo SHA-256): giữ repo đó.
  const own = fs.existsSync(dotGit);
  if (own) fs.appendFileSync(path.join(dotGit, 'config'), IDENTITY);
  else copyGitDir(await emptyRepo('', git), dotGit);
  write(dir, files);
  const subs = Object.entries(links);
  if (subs.length > 0) write(dir, { '.gitmodules': subs.map(([at, l]) => `[submodule "${at}"]\n\tpath = ${at}\n\turl = ${l.url.replaceAll('\\', '/')}\n`).join('') });
  await git.run(dir, ['add', '-A']);
  if (subs.length > 0) await git.run(dir, ['update-index', '--add', ...subs.flatMap(([at, l]) => ['--cacheinfo', `160000,${l.sha},${at}`])]);
  await git.run(dir, ['commit', '-q', '-m', 'base']);
  return own ? git.out(dir, ['rev-parse', 'HEAD']) : fs.readFileSync(path.join(dotGit, 'refs', 'heads', 'main'), 'utf8').trim();
}

/** Gitdir của cây `dir`, theo thư mục `.git` hay file `.git` trỏ tới: đường dẫn thật (TEMP có thể là dạng 8.3), dấu `/`, như `git rev-parse --absolute-git-dir`. */
export function gitDirOf(dir: string): string {
  const dotGit = path.join(dir, '.git');
  const at = fs.statSync(dotGit).isDirectory() ? dotGit : path.resolve(dir, fs.readFileSync(dotGit, 'utf8').replace(/^gitdir: /, '').trimEnd());
  return fs.realpathSync.native(at).replaceAll('\\', '/');
}

/** Sau khi chép cây có sẵn: ghi lại stat của file trong index, như cây vừa checkout. */
export const refresh = async (git: GitClient, ...dirs: string[]): Promise<void> => {
  for (const d of dirs) await git.run(d, ['update-index', '-q', '--refresh']);
};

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

export interface FakeGh {
  /** Đường dẫn tuyệt đối của shim (`gh.cmd` / `gh`). */
  ghPath: string;
  /** Các lần gọi đã ghi (đối số + stdin). */
  calls(): { args: string[]; stdin: string }[];
}

/** `gh` giả (Q8): sinh shim gọi `node test/fixtures/fake-gh.ts <cfg>` vào thư mục tạm. */
export interface FakeGhConfig {
  labels?: string[];
  login?: string;
  fail?: boolean;
  /** `pr create` báo PR đã có (exit 1). */
  exists?: boolean;
  url?: string;
  /** Kết quả `pr list --json …` (lọc theo `--head=` và `--state open` nếu có). */
  prs?: { headRefName: string; headRefOid?: string; state: string; isCrossRepository?: boolean; url?: string }[];
  /** `pr list` trả exit 1. */
  listFail?: boolean;
}

export function fakeGh(cfg: FakeGhConfig = {}): FakeGh {
  const dir = tmp('gh giả ');
  const log = path.join(dir, 'calls.jsonl');
  const cfgPath = path.join(dir, 'cfg.json');
  fs.writeFileSync(cfgPath, JSON.stringify({ ...cfg, log }));
  fs.writeFileSync(log, '');
  const script = path.join(import.meta.dirname, 'fixtures', 'fake-gh.ts');
  let ghPath: string;
  if (process.platform === 'win32') {
    ghPath = path.join(dir, 'gh.cmd');
    fs.writeFileSync(ghPath, `@"${process.execPath}" "${script}" "${cfgPath}" %*\r\n`);
  } else {
    ghPath = path.join(dir, 'gh');
    fs.writeFileSync(ghPath, `#!/bin/sh\nexec "${process.execPath}" "${script}" "${cfgPath}" "$@"\n`, { mode: 0o755 });
  }
  const calls = (): { args: string[]; stdin: string }[] =>
    fs
      .readFileSync(log, 'utf8')
      .split('\n')
      .filter((l) => l !== '')
      .map((l) => JSON.parse(l) as { args: string[]; stdin: string });
  return { ghPath, calls };
}
