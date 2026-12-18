// Chặn agent đổi cấu hình git làm engine chạy chương trình (review #225): agent có shell chạy được `git config`
// trong worktree, git ghi vào `.git/config` dùng chung của repo (hay `--global`), rồi `status` / `commit` / `push`
// của engine chạy filter, textconv, sshCommand… ngoài sandbox, và cấu hình còn lại trong checkout của dev.
// Cách chặn: chụp các khoá nguy hiểm ngay trước mỗi bước agent, so lại sau bước đó (trước mọi lệnh git khác của engine);
// khác → (chỉ với config của repo) gỡ khoá agent thêm, đặt lại khoá thường, rồi báo lỗi để dừng bước. Config toàn cục
// đổi → chỉ báo lỗi, không khôi phục: dev cũng có thể sửa nó lúc session chạy (review local #232). Khoá thường khác (branch.*, user.*…) không
// bị so. Giá trị dễ chứa bí mật (remote url, credential, http.extraHeader…) chỉ lưu băm (Owner 2026-12-17, #234):
// phát hiện được khi bị đổi nhưng không đặt lại được giá trị cũ, dev tự sửa.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AbortSignalLike } from '@aidev/contracts';
import { MAX_SUBMODULE_DEPTH, commonDirOk, initializedSubmodules } from './clean.ts';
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
  // Ghi cookie ra file ngoài sandbox (review Duet #232).
  /^http\.(.+\.)?(savecookies|cookiefile)$/,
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
  /^submodule\..+\.(update|url)$/,
  /^ssh\.variant$/,
  /^lfs\.(customtransfer\..+\.path|extension\..+\.(clean|smudge)|standalonetransferagent)$/,
  // review #232: chạy chương trình khi fetch cục bộ / clone; cài hook sống sang session sau và các lần clone của dev.
  /^uploadpack\.packobjectshook$/,
  /^init\.templatedir$/,
  // ghi vết của git ra file / socket bất kỳ (lộ lệnh và đối số).
  /^trace2\.(normal|perf|event)target$/,
  // hook khai báo bằng config (git mới); `core.hooksPath` rỗng không tắt được loại này.
  /^hook\..+\.command$/,
  // alias sống trong config dùng chung: session sau gọi `git ap` = `apply --unsafe-paths` (ghi file ra ngoài worktree), hay
  // alias `!…` chạy lệnh shell (review #239).
  /^alias\./,
];

export const isRiskyConfigKey = (key: string): boolean => RISKY_KEYS.some((re) => re.test(key.toLowerCase()));

/** Khoá nguy hiểm của một file → các giá trị nguyên văn (đúng thứ tự). Khoá `''` = file không đọc được. */
type RiskyEntries = Record<string, string[]>;

/**
 * Giá trị dễ chứa bí mật: khớp `GIT_CONFIG_SECRET_KEY_PATTERNS` của contracts (#234). Chép tại đây cho tới khi #234
 * được đồng bộ xuống `int/p2-2a`, rồi import từ `@aidev/contracts`.
 */
const SECRET_KEYS: readonly RegExp[] = [
  /^remote\..+\.(url|pushurl|proxy)$/,
  /^submodule\..+\.url$/,
  /^url\..+\.(insteadof|pushinsteadof)$/,
  /^http\.(.+\.)?(extraheader|proxy)$/,
  /^credential\./,
];
const URL_SECTIONS = new Set(['http', 'credential', 'url']);

export const isSecretConfigKey = (key: string): boolean => SECRET_KEYS.some((re) => re.test(key.toLowerCase()));

/** Giá trị trong ảnh chụp: nguyên văn, hoặc băm SHA-256 (hex) của `salt` nối với giá trị. Cùng dạng `GitConfigValue` (#234). */
export type GitConfigValue = string | { sha256: string };

/** `repo`: config repo chung / worktree / submodule và file chúng include; `global`: config toàn cục và file nó include. */
export type GitConfigScope = 'repo' | 'global';

export interface GitConfigFileSnapshot {
  path: string;
  /** Đổi ở `global` → chỉ báo, không khôi phục. */
  scope: GitConfigScope;
  /** File có lúc chụp không. Không lưu nội dung thô (có thể chứa token). */
  exists: boolean;
  /** Khoá (subsection URL đã băm, xem `storedKey`) → giá trị (khoá bí mật chỉ có băm). */
  entries: Record<string, GitConfigValue[]>;
}

/**
 * Ảnh chụp cấu hình git của một worktree, cùng dạng `GitConfigSnapshot` của contracts (#234). Dữ liệu thuần (JSON được);
 * bên gọi giữ (workspace_json), không ghi vào cây hay gitdir.
 */
export interface GitConfigSnapshot {
  worktree: string;
  /** 16 byte ngẫu nhiên (hex) của ảnh chụp này, nối trước giá trị khi băm. */
  salt: string;
  files: GitConfigFileSnapshot[];
  /** Thư mục `modules/` của các gitdir: file `config` mới xuất hiện ở đây cũng bị so (submodule agent tự khởi tạo). */
  modulesDirs: string[];
}

const hash = (salt: string, v: string): string => createHash('sha256').update(salt).update(v).digest('hex');

/** Khoá như lưu trong ảnh chụp: subsection của `http.<url>.*`, `credential.<url>.*`, `url.<base>.*` → `sha256:<hex>`. */
function storedKey(salt: string, key: string): string {
  const first = key.indexOf('.');
  const last = key.lastIndexOf('.');
  if (first < 0 || first === last || !URL_SECTIONS.has(key.slice(0, first))) return key;
  return `${key.slice(0, first)}.sha256:${hash(salt, key.slice(first + 1, last))}${key.slice(last)}`;
}

/** Đổi các khoá đọc được sang dạng lưu: khoá đã che subsection → giá trị (bí mật thì băm), kèm khoá thật để gỡ khi khôi phục. */
function toStored(salt: string, entries: RiskyEntries): { stored: Record<string, GitConfigValue[]>; realKey: Map<string, string> } {
  const stored: Record<string, GitConfigValue[]> = {};
  const realKey = new Map<string, string>();
  for (const [key, values] of Object.entries(entries)) {
    const k = storedKey(salt, key);
    realKey.set(k, key);
    stored[k] = isSecretConfigKey(key) ? values.map((v) => ({ sha256: hash(salt, v) })) : [...values];
  }
  return { stored, realKey };
}

export interface GitConfigChange {
  file: string;
  scope: GitConfigScope;
  /** Khoá như lưu trong ảnh chụp (subsection URL đã băm, không chứa bí mật). `''` = cả file; `commondir` = file `commondir` của gitdir. */
  key: string;
}

export class GitConfigChangedError extends Error {
  readonly code = 'git_config_changed';
  readonly changes: readonly GitConfigChange[];
  /**
   * `true` = đã khôi phục xong; `false` = còn chỗ dev phải tự xem: khoá chỉ lưu băm bị đổi / xoá (đã gỡ giá trị mới),
   * file có lúc chụp mà nay bị xoá hoặc git không đọc được, mọi thay đổi ở config toàn cục.
   */
  readonly restored: boolean;
  constructor(changes: readonly GitConfigChange[], restored: boolean) {
    const list = changes.map((c) => `${c.file}${c.scope === 'global' ? ' (toàn cục)' : ''}: ${c.key || '(cả file)'}`).join('; ');
    const how = restored
      ? 'đã khôi phục'
      : 'CHƯA khôi phục hết, dev cần tự xem (config toàn cục không tự khôi phục vì có thể do dev sửa; giá trị bí mật chỉ lưu băm; file bị xoá / ghi hỏng)';
    super(`Cấu hình git bị đổi trong lúc agent chạy (${how}): ${list}`);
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
  await visit(pinGit(git, worktree, gitDir, rootCommonDir(gitDir)), worktree, 0);
  return { files: [...new Set(files)], modulesDirs };
}

/** Mọi file tên `name` dưới các thư mục `modules/` (gitdir của submodule, kể cả lồng nhau). */
function moduleFiles(modulesDirs: readonly string[], name: string): string[] {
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
      if (e.isFile() && e.name === name) found.push(path.normalize(p));
      else if (e.isDirectory() && !e.isSymbolicLink() && e.name !== 'objects') walk(p, depth + 1);
    }
  };
  for (const d of modulesDirs) walk(d, 0);
  return found;
}

const moduleConfigs = (modulesDirs: readonly string[]): string[] => moduleFiles(modulesDirs, 'config');

export interface CaptureGitConfigOptions {
  worktree: string;
  /** Gitdir của worktree từ `addWorktree` / `createSessionWorktree` (không đọc lại file `.git` trong cây). */
  gitDir: string;
  /** File cấu hình toàn cục cần so; bỏ trống = hỏi git. `[]` = không so cấu hình toàn cục. */
  globalFiles?: readonly string[];
  signal?: AbortSignalLike;
}

/**
 * Thư mục chung của gitdir gốc (engine tạo: `<common>/worktrees/<tên>`), suy từ đường dẫn; gitdir khác (repo thường)
 * → `undefined`. Chỉ dùng cho gốc: gitdir submodule có thể nằm dưới `modules/…/worktrees/` (review Duet #225).
 */
function rootCommonDir(gitDir: string): string | undefined {
  return path.basename(path.dirname(gitDir)) === 'worktrees' ? path.dirname(path.dirname(gitDir)) : undefined;
}

/**
 * `commondir` của gitdir đã ghim trỏ sai (bản chép `.git` chung có config của agent, review local #225) hay gitdir
 * submodule dưới `modules/` có `commondir` → các thay đổi tương ứng. Git đọc `commondir` cả khi ghim `--git-dir`.
 */
function commonDirChanges(gitDir: string, modulesDirs: readonly string[]): GitConfigChange[] {
  const out: GitConfigChange[] = [];
  let real: string;
  try {
    real = fs.realpathSync.native(gitDir);
  } catch {
    return [{ file: path.join(gitDir, 'commondir'), scope: 'repo', key: 'commondir' }];
  }
  if (!commonDirOk(real, rootCommonDir(real) !== undefined)) out.push({ file: path.join(gitDir, 'commondir'), scope: 'repo', key: 'commondir' });
  for (const f of moduleFiles(modulesDirs, 'commondir')) out.push({ file: f, scope: 'repo', key: 'commondir' });
  return out;
}

/** Ghi lại `commondir` đúng của gitdir worktree (`../..`, như git ghi); xoá `commondir` trong gitdir submodule. */
function restoreCommonDir(gitDir: string, change: GitConfigChange): void {
  fs.rmSync(change.file, { force: true });
  if (path.normalize(change.file) === path.normalize(path.join(gitDir, 'commondir'))) fs.writeFileSync(change.file, '../..\n');
}

/**
 * Chụp khoá nguy hiểm trong mọi file cấu hình git áp cho `worktree`: `config` / `config.worktree` của repo (dùng chung
 * với checkout của dev), của worktree và của từng submodule đã khởi tạo, file toàn cục, và các file chúng `include`.
 * Gọi ngay trước mỗi bước agent (sau `submodule update` lúc tạo). `commondir` của gitdir sai → ném lỗi, không chụp.
 */
export async function captureGitConfig(git: GitClient, opts: CaptureGitConfigOptions): Promise<GitConfigSnapshot> {
  const { worktree } = opts;
  const bad = commonDirChanges(opts.gitDir, []);
  if (bad.length > 0) throw new GitConfigChangedError(bad, false);
  const loc = await configLocations(git, worktree, opts.gitDir, opts.signal);
  const globals = opts.globalFiles ? opts.globalFiles.map((p) => path.normalize(p)) : await globalConfigFiles(git, opts.signal);
  // File include kế thừa phạm vi của file include nó; file vừa của repo vừa toàn cục → `repo` (xếp trước).
  const queue: { file: string; scope: GitConfigScope }[] = [
    ...[...loc.files, ...moduleConfigs(loc.modulesDirs)].map((file) => ({ file, scope: 'repo' as const })),
    ...globals.map((file) => ({ file, scope: 'global' as const })),
  ];
  const salt = randomBytes(16).toString('hex');
  const files: GitConfigFileSnapshot[] = [];
  const seen = new Set<string>();
  while (queue.length > 0 && files.length < 256) {
    const { file, scope } = queue.shift() as { file: string; scope: GitConfigScope };
    if (seen.has(file)) continue;
    seen.add(file);
    const entries = (await readRisky(git, file, opts.signal)) ?? {};
    files.push({ path: file, scope, exists: fs.existsSync(file), entries: toStored(salt, entries).stored });
    queue.push(...includeTargets(file, entries).map((f) => ({ file: f, scope })));
  }
  return { worktree, salt, files, modulesDirs: loc.modulesDirs };
}

const valueKey = (v: GitConfigValue): string => (typeof v === 'string' ? `s:${v}` : `h:${v.sha256}`);
const sameValues = (a: readonly GitConfigValue[] | undefined, b: readonly GitConfigValue[] | undefined): boolean =>
  (a ?? []).length === (b ?? []).length && (a ?? []).every((v, i) => valueKey(v) === valueKey((b ?? [])[i] as GitConfigValue));

/** Các khoá nguy hiểm khác với ảnh chụp (thêm, đổi, xoá), kể cả trong file `config` mới dưới `modules/`; file bị xoá → `''`. */
export async function diffGitConfig(git: GitClient, snap: GitConfigSnapshot, signal?: AbortSignalLike): Promise<GitConfigChange[]> {
  const known = new Map(snap.files.map((f) => [f.path, f]));
  const extra = moduleConfigs(snap.modulesDirs).filter((p) => !known.has(p));
  const changes: GitConfigChange[] = [];
  for (const file of [...known.keys(), ...extra]) {
    const orig = known.get(file);
    const scope: GitConfigScope = orig?.scope ?? 'repo';
    const read = await readRisky(git, file, signal);
    if ((read === null && orig?.exists === true) || (read !== null && '' in read)) {
      changes.push({ file, scope, key: '' });
      continue;
    }
    const before = orig?.entries ?? {};
    const now = toStored(snap.salt, read ?? {}).stored;
    for (const key of new Set([...Object.keys(before), ...Object.keys(now)])) {
      if (!sameValues(before[key], now[key])) changes.push({ file, scope, key });
    }
  }
  return changes;
}

/**
 * Khôi phục những gì khôi phục được, chỉ trong config của repo (thay đổi `global` bỏ qua): khoá agent thêm → gỡ; khoá thường bị đổi / xoá → đặt lại giá trị nguyên văn; khoá
 * bí mật (chỉ có băm) bị đổi → gỡ giá trị mới (không để engine dùng url / helper của agent), dev đặt lại giá trị cũ.
 * File mới mà git không đọc được → xoá; file có lúc chụp mà nay bị xoá hay ghi hỏng → để nguyên (không có nội dung gốc).
 */
export async function restoreGitConfig(git: GitClient, snap: GitConfigSnapshot, changes: readonly GitConfigChange[], signal?: AbortSignalLike): Promise<void> {
  const known = new Map(snap.files.map((f) => [f.path, f]));
  const current = new Map<string, Map<string, string>>();
  const realKeys = async (file: string): Promise<Map<string, string>> => {
    let m = current.get(file);
    if (!m) {
      m = toStored(snap.salt, (await readRisky(git, file, signal)) ?? {}).realKey;
      current.set(file, m);
    }
    return m;
  };
  for (const { file, scope, key } of changes) {
    if (scope === 'global') continue;
    const orig = known.get(file);
    if (key === '') {
      if (orig?.exists !== true) fs.rmSync(file, { force: true });
      continue;
    }
    const now = (await realKeys(file)).get(key);
    // exit 5 = khoá không có.
    if (now !== undefined) await git.run(os.tmpdir(), ['config', '--file', file, '--unset-all', now], { signal, okCodes: [0, 5] });
    const values = orig?.entries[key] ?? [];
    if (values.some((v) => typeof v !== 'string') || key.includes('.sha256:')) continue;
    for (const v of values) await git.run(os.tmpdir(), ['config', '--file', file, '--add', key, v as string], { signal });
  }
}

export interface EnforceGitConfigRequest {
  snapshot: GitConfigSnapshot;
  /** Gitdir đã ghim của worktree: kiểm `commondir` của nó. */
  gitDir: string;
  signal?: AbortSignalLike;
}

/**
 * Gọi sau mỗi bước agent, trước mọi lệnh git khác của engine trên worktree. Kiểm `commondir` (gitdir đã ghim và gitdir
 * submodule), rồi so khoá nguy hiểm. Có thay đổi → khôi phục những gì khôi phục được (config repo) rồi ném `GitConfigChangedError` để
 * bên gọi dừng bước (lỗi kèm danh sách khoá đã che bí mật, và cờ đã khôi phục hết hay chưa).
 */
export async function enforceGitConfig(git: GitClient, req: EnforceGitConfigRequest): Promise<void> {
  const { snapshot: snap, gitDir, signal } = req;
  const common = commonDirChanges(gitDir, snap.modulesDirs);
  // `commondir` sai thì đọc config qua git cũng sai chỗ: sửa nó trước, rồi mới so.
  for (const c of common) restoreCommonDir(gitDir, c);
  const changes = [...common, ...(await diffGitConfig(git, snap, signal))];
  if (changes.length === 0) return;
  let restored: boolean;
  try {
    await restoreGitConfig(git, snap, changes.filter((c) => c.key !== 'commondir'), signal);
    restored = commonDirChanges(gitDir, snap.modulesDirs).length === 0 && (await diffGitConfig(git, snap, signal)).length === 0;
  } catch {
    restored = false;
  }
  throw new GitConfigChangedError(changes, restored);
}
