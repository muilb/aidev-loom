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
import {
  GIT_CONFIG_SNAPSHOT_LIMITS, GIT_CONFIG_URL_SECTIONS, GitConfigEnforceResultSchema, GitConfigSnapshotSchema, isSecretGitConfigKey,
  type AbortSignalLike, type GitConfigChange, type GitConfigChangeKind, type GitConfigEnforceResult, type GitConfigFileSnapshot,
  type GitConfigSnapshot, type GitConfigValue,
} from '@aidev/contracts';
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

/** Giá trị dễ chứa bí mật: `isSecretGitConfigKey` của contracts (so không phân biệt hoa thường, #234, #245). */
export const isSecretConfigKey = isSecretGitConfigKey;
const URL_SECTIONS = new Set(GIT_CONFIG_URL_SECTIONS);

/** `repo`: config repo chung / worktree / submodule và file chúng include; `global`: config toàn cục và file nó include. */
export type GitConfigScope = 'repo' | 'global';

/**
 * Ảnh chụp và kết quả so có schema ở contracts (`git-config-snapshot.ts`): ảnh chụp là dữ liệu thuần (JSON được), bên gọi
 * giữ (`workspace_json.gitConfig`), không ghi vào cây hay gitdir.
 */
export type { GitConfigChange, GitConfigEnforceResult, GitConfigFileSnapshot, GitConfigSnapshot, GitConfigValue };

/**
 * Cấu hình git thật vượt trần của ảnh chụp (`GIT_CONFIG_SNAPSHOT_LIMITS`: hơn 512 khoá nguy hiểm trong một file, hơn 256
 * file…): không cắt bớt ảnh chụp (phần bị cắt sẽ không được so), từ chối chụp để bước agent không chạy (fail-closed,
 * review #245). Dev dọn cấu hình rồi chạy lại.
 */
export class GitConfigLimitError extends Error {
  readonly code = 'workspace_error';
  readonly reason = 'git_config_too_large';
  /** File vượt trần (`''` khi vượt trần số file / số thư mục `modules/`). */
  readonly file: string;
  constructor(file: string, message: string) {
    super(message);
    this.name = 'GitConfigLimitError';
    this.file = file;
  }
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

/** Một chỗ khác ảnh chụp (trước khi khôi phục). `key`: như trong ảnh chụp (subsection URL đã băm); `''` = cả file. */
interface ConfigDiff {
  file: string;
  scope: GitConfigScope;
  kind: GitConfigChangeKind;
  key: string;
  /** Giá trị mới (khoá thêm / đổi); bí mật chỉ có băm. */
  now?: GitConfigValue[];
}

/** Mô tả ngắn các thay đổi (không chứa bí mật: khoá đã che subsection URL, không có giá trị). */
export function describeGitConfigChanges(r: GitConfigEnforceResult): string {
  const restored = r.changes.every((c) => c.restored);
  const list = r.changes.map((c) => `${c.file}${c.scope === 'global' ? ' (toàn cục)' : ''}: ${c.key || '(cả file)'}`).join('; ');
  const how = restored
    ? 'đã khôi phục'
    : 'CHƯA khôi phục hết, dev cần tự xem (config toàn cục không tự khôi phục vì có thể do dev sửa; giá trị bí mật chỉ lưu băm; file bị xoá / ghi hỏng)';
  return `Cấu hình git bị đổi trong lúc agent chạy (${how}): ${list}${r.truncated ? ' (danh sách đã cắt bớt)' : ''}`;
}

/** `commondir` của gitdir đã sai ngay lúc chụp: từ chối chụp (cấu hình git đọc qua đó không tin được). */
export class GitConfigChangedError extends Error {
  readonly code = 'git_config_changed';
  readonly result: GitConfigEnforceResult;
  constructor(result: GitConfigEnforceResult) {
    super(describeGitConfigChanges(result));
    this.name = 'GitConfigChangedError';
    this.result = result;
  }
  get changes(): readonly GitConfigChange[] {
    return this.result.changes;
  }
  /** `true` = mọi thay đổi đã khôi phục. */
  get restored(): boolean {
    return this.result.changes.every((c) => c.restored);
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
function commonDirChanges(gitDir: string, modulesDirs: readonly string[]): ConfigDiff[] {
  const out: ConfigDiff[] = [];
  const diff = (file: string): ConfigDiff => ({ file, scope: 'repo', kind: 'commondir', key: 'commondir' });
  let real: string;
  try {
    real = fs.realpathSync.native(gitDir);
  } catch {
    return [diff(path.join(gitDir, 'commondir'))];
  }
  if (!commonDirOk(real, rootCommonDir(real) !== undefined)) out.push(diff(path.join(gitDir, 'commondir')));
  for (const f of moduleFiles(modulesDirs, 'commondir')) out.push(diff(f));
  return out;
}

/** Ghi lại `commondir` đúng của gitdir worktree (`../..`, như git ghi); xoá `commondir` trong gitdir submodule. */
function restoreCommonDir(gitDir: string, change: ConfigDiff): void {
  fs.rmSync(change.file, { force: true });
  if (path.normalize(change.file) === path.normalize(path.join(gitDir, 'commondir'))) fs.writeFileSync(change.file, '../..\n');
}

const LIMITS = GIT_CONFIG_SNAPSHOT_LIMITS;

/** Kiểm trần của một file trước khi đưa vào ảnh chụp: vượt → `GitConfigLimitError` (không cắt bớt). */
function assertFileWithinLimits(file: string, entries: Record<string, GitConfigValue[]>): void {
  const keys = Object.keys(entries);
  const tooLarge = (what: string): never => {
    throw new GitConfigLimitError(file, `Cấu hình git ${file} ${what}: không chụp được đủ để so sau bước agent, bước không chạy. Dọn bớt cấu hình rồi chạy lại.`);
  };
  if (keys.length > LIMITS.keys) tooLarge(`có ${keys.length} khoá nguy hiểm, quá trần ${LIMITS.keys}`);
  for (const k of keys) {
    const values = entries[k] ?? [];
    if (k.length > 1024) tooLarge(`có khoá dài hơn 1024 ký tự`);
    if (values.length > LIMITS.values) tooLarge(`có khoá ${k} với ${values.length} giá trị, quá trần ${LIMITS.values}`);
    if (values.some((v) => typeof v === 'string' && v.length > LIMITS.value)) tooLarge(`có giá trị của ${k} dài hơn ${LIMITS.value} ký tự`);
  }
}

/**
 * Chụp khoá nguy hiểm trong mọi file cấu hình git áp cho `worktree`: `config` / `config.worktree` của repo (dùng chung
 * với checkout của dev), của worktree và của từng submodule đã khởi tạo, file toàn cục, và các file chúng `include`.
 * Gọi ngay trước mỗi bước agent (sau `submodule update` lúc tạo). `commondir` của gitdir sai → `GitConfigChangedError`;
 * vượt trần của ảnh chụp (`GIT_CONFIG_SNAPSHOT_LIMITS`, vd hơn 512 khoá nguy hiểm trong một file) → `GitConfigLimitError`:
 * không cắt bớt ảnh chụp (review #245).
 */
export async function captureGitConfig(git: GitClient, opts: CaptureGitConfigOptions): Promise<GitConfigSnapshot> {
  const { worktree } = opts;
  const bad = commonDirChanges(opts.gitDir, []);
  if (bad.length > 0) throw new GitConfigChangedError({ changes: bad.map((d) => ({ file: d.file, scope: d.scope, kind: d.kind, key: d.key, restored: false })) });
  const loc = await configLocations(git, worktree, opts.gitDir, opts.signal);
  if (loc.modulesDirs.length > LIMITS.modulesDirs) {
    throw new GitConfigLimitError('', `Worktree có ${loc.modulesDirs.length} gitdir submodule, quá trần ${LIMITS.modulesDirs} của ảnh chụp cấu hình git`);
  }
  const globals = opts.globalFiles ? opts.globalFiles.map((p) => path.normalize(p)) : await globalConfigFiles(git, opts.signal);
  // File include kế thừa phạm vi của file include nó; file vừa của repo vừa toàn cục → `repo` (xếp trước).
  const queue: { file: string; scope: GitConfigScope }[] = [
    ...[...loc.files, ...moduleConfigs(loc.modulesDirs)].map((file) => ({ file, scope: 'repo' as const })),
    ...globals.map((file) => ({ file, scope: 'global' as const })),
  ];
  const salt = randomBytes(16).toString('hex');
  const files: GitConfigFileSnapshot[] = [];
  const seen = new Set<string>();
  while (queue.length > 0) {
    const { file, scope } = queue.shift() as { file: string; scope: GitConfigScope };
    if (seen.has(file)) continue;
    seen.add(file);
    if (files.length >= LIMITS.files) throw new GitConfigLimitError(file, `Hơn ${LIMITS.files} file cấu hình git áp cho worktree (kể cả file include): quá trần của ảnh chụp`);
    const entries = (await readRisky(git, file, opts.signal)) ?? {};
    const stored = toStored(salt, entries).stored;
    assertFileWithinLimits(file, stored);
    files.push({ path: file, scope, exists: fs.existsSync(file), entries: stored });
    queue.push(...includeTargets(file, entries).map((f) => ({ file: f, scope })));
  }
  const snap = GitConfigSnapshotSchema.safeParse({ worktree, salt, files, modulesDirs: loc.modulesDirs });
  if (!snap.success) throw new GitConfigLimitError('', `Ảnh chụp cấu hình git không hợp lệ: ${snap.error.issues[0]?.message ?? ''}`);
  return snap.data;
}

const valueKey = (v: GitConfigValue): string => (typeof v === 'string' ? `s:${v}` : `h:${v.sha256}`);
const sameValues = (a: readonly GitConfigValue[] | undefined, b: readonly GitConfigValue[] | undefined): boolean =>
  (a ?? []).length === (b ?? []).length && (a ?? []).every((v, i) => valueKey(v) === valueKey((b ?? [])[i] as GitConfigValue));

export type GitConfigDiff = ConfigDiff;

/** Các khoá nguy hiểm khác với ảnh chụp (thêm, đổi, xoá), kể cả trong file `config` mới dưới `modules/`; file bị xoá → `file`. */
export async function diffGitConfig(git: GitClient, snap: GitConfigSnapshot, signal?: AbortSignalLike): Promise<GitConfigDiff[]> {
  const known = new Map(snap.files.map((f) => [f.path, f]));
  const extra = moduleConfigs(snap.modulesDirs).filter((p) => !known.has(p));
  const changes: ConfigDiff[] = [];
  for (const file of [...known.keys(), ...extra]) {
    const orig = known.get(file);
    const scope: GitConfigScope = orig?.scope ?? 'repo';
    const read = await readRisky(git, file, signal);
    if ((read === null && orig?.exists === true) || (read !== null && '' in read)) {
      changes.push({ file, scope, kind: 'file', key: '' });
      continue;
    }
    const before = orig?.entries ?? {};
    const now = toStored(snap.salt, read ?? {}).stored;
    for (const key of new Set([...Object.keys(before), ...Object.keys(now)])) {
      if (sameValues(before[key], now[key])) continue;
      const kind: GitConfigChangeKind = before[key] === undefined ? 'added' : now[key] === undefined ? 'removed' : 'changed';
      changes.push({ file, scope, kind, key, ...(now[key] !== undefined ? { now: now[key] } : {}) });
    }
  }
  return changes;
}

/**
 * Khôi phục những gì khôi phục được, chỉ trong config của repo (thay đổi `global` bỏ qua): khoá agent thêm → gỡ; khoá thường bị đổi / xoá → đặt lại giá trị nguyên văn; khoá
 * bí mật (chỉ có băm) bị đổi → gỡ giá trị mới (không để engine dùng url / helper của agent), dev đặt lại giá trị cũ.
 * File mới mà git không đọc được → xoá; file có lúc chụp mà nay bị xoá hay ghi hỏng → để nguyên (không có nội dung gốc).
 */
export async function restoreGitConfig(
  git: GitClient, snap: GitConfigSnapshot, changes: readonly Pick<ConfigDiff, 'file' | 'scope' | 'key'>[], signal?: AbortSignalLike,
): Promise<void> {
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

const diffId = (d: Pick<ConfigDiff, 'file' | 'key'>): string => `${d.file}\u0000${d.key}`;

/** Thay đổi theo schema contracts: `values` chỉ cho khoá thêm / đổi không bí mật; `restored` theo luật của schema (#245). */
function toChange(d: ConfigDiff, left: ReadonlySet<string> | null): GitConfigChange {
  const secret = d.kind !== 'file' && d.kind !== 'commondir' && isSecretGitConfigKey(d.key);
  const restorable = d.scope === 'repo' && d.kind !== 'file' && !(secret && (d.kind === 'changed' || d.kind === 'removed'));
  const shown = (d.kind === 'added' || d.kind === 'changed') && !secret && d.now !== undefined && d.now.every((v) => typeof v === 'string');
  const values = shown ? (d.now as string[]).slice(0, LIMITS.values).map((v) => v.slice(0, LIMITS.value)) : [];
  return {
    file: d.file, scope: d.scope, kind: d.kind, key: d.key.slice(0, 1024),
    ...(values.length > 0 ? { values } : {}),
    restored: restorable && left !== null && !left.has(diffId(d)),
  };
}

/**
 * Gọi sau mỗi bước agent, trước mọi lệnh git khác của engine trên worktree. Kiểm `commondir` (gitdir đã ghim và gitdir
 * submodule), rồi so khoá nguy hiểm. Có thay đổi → khôi phục những gì khôi phục được (config repo), rồi trả kết quả có cấu
 * trúc (`GitConfigEnforceResult` của contracts: từng thay đổi, đã khôi phục chưa; hơn 512 thay đổi → `truncated`). Không ném vì
 * có thay đổi; `changes` rỗng = không đổi. Lỗi khác (git không chạy được) vẫn ném.
 */
export async function enforceGitConfig(git: GitClient, req: EnforceGitConfigRequest): Promise<GitConfigEnforceResult> {
  const { snapshot: snap, gitDir, signal } = req;
  const common = commonDirChanges(gitDir, snap.modulesDirs);
  // `commondir` sai thì đọc config qua git cũng sai chỗ: sửa nó trước, rồi mới so.
  for (const c of common) restoreCommonDir(gitDir, c);
  const diffs = [...common, ...(await diffGitConfig(git, snap, signal))];
  if (diffs.length === 0) return { changes: [] };
  let left: Set<string> | null;
  try {
    await restoreGitConfig(git, snap, diffs.filter((c) => c.kind !== 'commondir'), signal);
    left = new Set([...commonDirChanges(gitDir, snap.modulesDirs), ...(await diffGitConfig(git, snap, signal))].map(diffId));
  } catch {
    left = null;
  }
  const changes = diffs.map((d) => toChange(d, left));
  const truncated = changes.length > LIMITS.changes;
  return GitConfigEnforceResultSchema.parse({ changes: changes.slice(0, LIMITS.changes), ...(truncated ? { truncated: true } : {}) });
}
