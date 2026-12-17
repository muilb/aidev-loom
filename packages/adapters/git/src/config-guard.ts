// Chặn agent đổi cấu hình git làm engine chạy chương trình (review #225): agent có shell chạy được `git config`
// trong worktree, git ghi vào `.git/config` dùng chung của repo (hay `--global`), rồi `status` / `commit` / `push`
// của engine chạy filter, textconv, sshCommand… ngoài sandbox, và cấu hình còn lại trong checkout của dev.
// Cách chặn: chụp các khoá nguy hiểm lúc tạo worktree, so lại sau mỗi bước agent (trước mọi lệnh git khác của engine);
// khác → khôi phục đúng các khoá đó và báo lỗi để dừng bước. Khoá thường (branch.*, user.*…) không bị so, nên việc dev
// tự dùng git trong checkout của mình không làm hỏng session.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AbortSignalLike } from '@aidev/contracts';
import { MAX_SUBMODULE_DEPTH, initializedSubmodules } from './clean.ts';
import { pinGit, type GitClient } from './git.ts';

/**
 * Khoá làm git chạy chương trình, đổi gốc cây, nạp file cấu hình khác, đổi nơi push / fetch (agent trỏ `origin` sang
 * máy lạ thì push và bước kiểm sau push cùng tới máy đó, review #232) hay tắt bảo vệ (ký commit, kiểm chứng chỉ TLS).
 * So trên khoá viết thường (git không phân biệt hoa thường ở section / tên khoá).
 */
const RISKY_KEYS: readonly RegExp[] = [
  /^filter\..+\.(clean|smudge|process)$/,
  /^diff\.external$/,
  /^diff\..+\.(textconv|command)$/,
  /^merge\..+\.driver$/,
  /^core\.(fsmonitor|hookspath|sshcommand|gitproxy|askpass|editor|pager|worktree|alternaterefscommand|bare)$/,
  /^commit\.gpgsign$/,
  /^tag\.gpgsign$/,
  /^http\.(.+\.)?(sslverify|proxy|sslcainfo|sslcapath|sslbackend|extraheader)$/,
  /^sequence\.editor$/,
  /^pager\./,
  /^gpg\.(.+\.)?program$/,
  /^gpg\.ssh\.defaultkeycommand$/,
  /^credential\.(.+\.)?helper$/,
  /^include\.path$/,
  /^includeif\..+\.path$/,
  /^remote\..+\.(url|pushurl|uploadpack|receivepack|vcs|proxy)$/,
  /^url\..+\.(insteadof|pushinsteadof)$/,
  /^protocol\.(.+\.)?allow$/,
  /^submodule\..+\.update$/,
  /^ssh\.variant$/,
  /^lfs\.(customtransfer\..+\.path|extension\..+\.(clean|smudge)|standalonetransferagent)$/,
];

export const isRiskyConfigKey = (key: string): boolean => RISKY_KEYS.some((re) => re.test(key.toLowerCase()));

/** Khoá nguy hiểm của một file → các giá trị (đúng thứ tự). Khoá `''` = file không đọc được. */
type RiskyEntries = Record<string, string[]>;

export interface GitConfigFileSnapshot {
  path: string;
  /** Nội dung gốc (base64); `null` = file chưa có. Dùng khi file bị ghi hỏng, không đọc được bằng git. */
  raw: string | null;
  entries: RiskyEntries;
}

/** Ảnh chụp cấu hình git của một worktree. Dữ liệu thuần (JSON được); bên gọi giữ, không ghi vào cây hay gitdir. */
export interface GitConfigSnapshot {
  worktree: string;
  files: GitConfigFileSnapshot[];
  /** Thư mục `modules/` của các gitdir: file `config` mới xuất hiện ở đây cũng bị so (submodule agent tự khởi tạo). */
  modulesDirs: string[];
}

export interface GitConfigChange {
  file: string;
  /** `''` khi cả file không đọc được. */
  key: string;
}

export class GitConfigChangedError extends Error {
  readonly code = 'git_config_changed';
  readonly changes: readonly GitConfigChange[];
  /** `true` = đã khôi phục xong; `false` = còn khoá chưa khôi phục được (xem `message`). */
  readonly restored: boolean;
  constructor(changes: readonly GitConfigChange[], restored: boolean) {
    const list = changes.map((c) => `${c.file}: ${c.key || '(cả file)'}`).join('; ');
    super(`Cấu hình git bị đổi trong lúc agent chạy (${restored ? 'đã khôi phục' : 'CHƯA khôi phục được'}): ${list}`);
    this.name = 'GitConfigChangedError';
    this.changes = changes;
    this.restored = restored;
  }
}

/** Đọc khoá nguy hiểm của `file` bằng `git config --file … --list -z` (không theo include, không chạy chương trình nào). */
async function readRisky(git: GitClient, file: string, signal?: AbortSignalLike): Promise<RiskyEntries | null> {
  if (!fs.existsSync(file)) return null;
  const res = await git.run(os.tmpdir(), ['config', '--file', file, '--list', '-z'], { signal, okCodes: [0, 1, 3, 128] });
  if (res.exitCode !== 0) return { '': ['(không đọc được)'] };
  const out: RiskyEntries = {};
  for (const rec of res.stdout.split('\0')) {
    if (rec === '') continue;
    const nl = rec.indexOf('\n');
    const key = nl < 0 ? rec : rec.slice(0, nl);
    if (!isRiskyConfigKey(key)) continue;
    (out[key] ??= []).push(nl < 0 ? '' : rec.slice(nl + 1));
  }
  return out;
}

/** Đích của `include.path` / `includeIf.*.path`: `~/` theo thư mục nhà, đường dẫn tương đối theo thư mục của file. */
function includeTargets(file: string, entries: RiskyEntries): string[] {
  const out: string[] = [];
  for (const [key, values] of Object.entries(entries)) {
    if (!/^include(if\..+)?\.path$/i.test(key)) continue;
    for (const v of values) {
      const p = v.startsWith('~/') ? path.join(os.homedir(), v.slice(2)) : path.resolve(path.dirname(file), v);
      out.push(path.normalize(p));
    }
  }
  return out;
}

/** File cấu hình toàn cục theo git (`git var GIT_CONFIG_GLOBAL`, git ≥ 2.42); không được thì `~/.gitconfig` + XDG. */
async function globalConfigFiles(git: GitClient, signal?: AbortSignalLike): Promise<string[]> {
  const res = await git.run(os.tmpdir(), ['var', 'GIT_CONFIG_GLOBAL'], { signal, okCodes: [0, 1, 128, 129] });
  const listed = res.exitCode === 0 ? res.stdout.split(/\r?\n/).filter((l) => l.trim() !== '') : [];
  if (listed.length > 0) return listed.map((p) => path.normalize(p));
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return [path.join(xdg, 'git', 'config'), path.join(os.homedir(), '.gitconfig')];
}

/** Gitdir và thư mục chung (common dir) của cây `dir` theo client `git` (đã ghim hay chưa), đường dẫn tuyệt đối. */
async function gitDirs(git: GitClient, dir: string, signal?: AbortSignalLike): Promise<{ gitDir: string; commonDir: string }> {
  const gitDir = path.normalize(await git.out(dir, ['rev-parse', '--absolute-git-dir'], { signal }));
  const common = await git.out(dir, ['rev-parse', '--git-common-dir'], { signal });
  return { gitDir, commonDir: path.normalize(path.resolve(dir, common)) };
}

/**
 * Các file cấu hình git áp cho worktree và submodule đã khởi tạo, cùng thư mục `modules/` của từng gitdir. Gốc dùng
 * `gitDir` đã ghim (không theo file `.git` trong cây); submodule đọc lúc chụp, trước khi agent chạy.
 */
async function configLocations(git: GitClient, worktree: string, gitDir: string, signal?: AbortSignalLike): Promise<{ files: string[]; modulesDirs: string[] }> {
  const files: string[] = [];
  const modulesDirs: string[] = [];
  const visit = async (client: GitClient, dir: string, depth: number): Promise<void> => {
    const d = await gitDirs(client, dir, signal);
    files.push(path.join(d.commonDir, 'config'), path.join(d.commonDir, 'config.worktree'), path.join(d.gitDir, 'config.worktree'));
    modulesDirs.push(path.join(d.gitDir, 'modules'));
    if (depth >= MAX_SUBMODULE_DEPTH) return;
    for (const rel of await initializedSubmodules(client, dir, signal)) await visit(git, path.join(dir, rel), depth + 1);
  };
  await visit(pinGit(git, worktree, gitDir), worktree, 0);
  return { files: [...new Set(files)], modulesDirs };
}

/** Mọi file `config` dưới các thư mục `modules/` (gitdir của submodule, kể cả lồng nhau). */
function moduleConfigs(modulesDirs: readonly string[]): string[] {
  const found: string[] = [];
  const walk = (dir: string, depth: number): void => {
    if (depth > MAX_SUBMODULE_DEPTH * 4) return;
    let ents: fs.Dirent[];
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (e.isFile() && e.name === 'config') found.push(path.normalize(p));
      else if (e.isDirectory() && !e.isSymbolicLink() && e.name !== 'objects') walk(p, depth + 1);
    }
  };
  for (const d of modulesDirs) walk(d, 0);
  return found;
}

export interface CaptureGitConfigOptions {
  worktree: string;
  /** Gitdir của worktree từ `addWorktree` / `createSessionWorktree` (không đọc lại file `.git` trong cây). */
  gitDir: string;
  /** File cấu hình toàn cục cần so; bỏ trống = hỏi git. `[]` = không so cấu hình toàn cục. */
  globalFiles?: readonly string[];
  signal?: AbortSignalLike;
}

/**
 * Chụp khoá nguy hiểm trong mọi file cấu hình git áp cho `worktree`: `config` / `config.worktree` của repo (dùng chung
 * với checkout của dev), của worktree và của từng submodule đã khởi tạo, file toàn cục, và các file chúng `include`.
 * Gọi ngay sau khi tạo worktree (sau `submodule update` / sparse), trước khi agent chạy.
 */
export async function captureGitConfig(git: GitClient, opts: CaptureGitConfigOptions): Promise<GitConfigSnapshot> {
  const { worktree } = opts;
  const loc = await configLocations(git, worktree, opts.gitDir, opts.signal);
  const globals = opts.globalFiles ? opts.globalFiles.map((p) => path.normalize(p)) : await globalConfigFiles(git, opts.signal);
  const queue = [...loc.files, ...moduleConfigs(loc.modulesDirs), ...globals];
  const files: GitConfigFileSnapshot[] = [];
  const seen = new Set<string>();
  while (queue.length > 0 && files.length < 256) {
    const file = queue.shift() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    const entries = (await readRisky(git, file, opts.signal)) ?? {};
    const raw = fs.existsSync(file) ? fs.readFileSync(file).toString('base64') : null;
    files.push({ path: file, raw, entries });
    queue.push(...includeTargets(file, entries));
  }
  return { worktree, files, modulesDirs: loc.modulesDirs };
}

const sameValues = (a: readonly string[] | undefined, b: readonly string[] | undefined): boolean =>
  (a ?? []).length === (b ?? []).length && (a ?? []).every((v, i) => v === (b ?? [])[i]);

/** Các khoá nguy hiểm khác với ảnh chụp (thêm, đổi, xoá), kể cả trong file `config` mới dưới `modules/`. */
export async function diffGitConfig(git: GitClient, snap: GitConfigSnapshot, signal?: AbortSignalLike): Promise<GitConfigChange[]> {
  const known = new Map(snap.files.map((f) => [f.path, f]));
  const extra = moduleConfigs(snap.modulesDirs).filter((p) => !known.has(p));
  const changes: GitConfigChange[] = [];
  for (const file of [...known.keys(), ...extra]) {
    const before = known.get(file)?.entries ?? {};
    const now = (await readRisky(git, file, signal)) ?? {};
    if ('' in now) {
      changes.push({ file, key: '' });
      continue;
    }
    for (const key of new Set([...Object.keys(before), ...Object.keys(now)])) {
      if (!sameValues(before[key], now[key])) changes.push({ file, key });
    }
  }
  return changes;
}

/** Đưa từng khoá đổi về giá trị trong ảnh chụp; file không đọc được → ghi lại nội dung gốc (hoặc xoá nếu trước đó chưa có). */
export async function restoreGitConfig(git: GitClient, snap: GitConfigSnapshot, changes: readonly GitConfigChange[], signal?: AbortSignalLike): Promise<void> {
  const known = new Map(snap.files.map((f) => [f.path, f]));
  for (const { file, key } of changes) {
    const orig = known.get(file);
    if (key === '') {
      if (orig?.raw != null) fs.writeFileSync(file, Buffer.from(orig.raw, 'base64'));
      else fs.rmSync(file, { force: true });
      continue;
    }
    // exit 5 = khoá không có (đã bị xoá).
    await git.run(os.tmpdir(), ['config', '--file', file, '--unset-all', key], { signal, okCodes: [0, 5] });
    for (const v of orig?.entries[key] ?? []) await git.run(os.tmpdir(), ['config', '--file', file, '--add', key, v], { signal });
  }
}

/**
 * Gọi sau mỗi bước agent, trước mọi lệnh git khác của engine trên worktree. Có khoá nguy hiểm bị đổi → khôi phục rồi
 * ném `GitConfigChangedError` để bên gọi dừng bước (lỗi kèm danh sách khoá, và cờ đã khôi phục được hay chưa).
 */
export async function enforceGitConfig(git: GitClient, snap: GitConfigSnapshot, signal?: AbortSignalLike): Promise<void> {
  const changes = await diffGitConfig(git, snap, signal);
  if (changes.length === 0) return;
  let restored: boolean;
  try {
    await restoreGitConfig(git, snap, changes, signal);
    restored = (await diffGitConfig(git, snap, signal)).length === 0;
  } catch {
    restored = false;
  }
  throw new GitConfigChangedError(changes, restored);
}
