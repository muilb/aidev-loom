// Chặn agent đổi cấu hình git làm engine chạy chương trình (review #225): agent có shell chạy được `git config`
// trong worktree, git ghi vào `.git/config` dùng chung của repo (hay `--global`), rồi `status` / `commit` / `push`
// của engine chạy filter, textconv, sshCommand… ngoài sandbox, và cấu hình còn lại trong checkout của dev.
// Cách chặn: chụp các khoá nguy hiểm ngay trước mỗi bước agent, so lại sau bước đó (trước mọi lệnh git khác của engine);
// khác → (chỉ với config của repo) gỡ khoá agent thêm, đặt lại khoá thường, rồi báo lỗi để dừng bước. Config toàn cục
// đổi → chỉ báo lỗi, không khôi phục: dev cũng có thể sửa nó lúc session chạy (review local #232). Khoá thường khác (branch.*, user.*…) không
// bị so. Giá trị dễ chứa bí mật (remote url, credential, http.extraHeader…) chỉ lưu băm (Owner 2026-12-17, #234):
// phát hiện được khi bị đổi nhưng không đặt lại được giá trị cũ, dev tự sửa.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  GitConfigEnforceResultSchema, GitConfigSnapshotSchema, isSecretGitConfigKey, type AbortSignalLike, type GitConfigChange,
  type GitConfigChangeKind, type GitConfigEnforceResult, type GitConfigFileSnapshot, type GitConfigSnapshot, type GitConfigValue,
} from '@aidev/contracts';
import {
  FILE_KEY, attributesFileTargets, attributesFiles, defaultAttributesFiles, diffAttributes, infoConfigs, infoEntry, isAttributeKey, isLegacySnapshot,
  restoreAttributes,
} from './attributes-guard.ts';
import {
  commonDirChanges, configLocations, linkChanges, moduleConfigs, restoreCommonDir, submoduleChanges,
} from './config-locations.ts';
import {
  GitConfigChangedError, GitConfigLimitError, LIMITS, assertFileWithinLimits, diffId, sameValue, toChange, type ConfigDiff, type GitConfigScope,
} from './config-result.ts';
import { pinGit, type GitClient } from './git.ts';
import { ModuleDirsError } from './module-dirs.ts';
import { isPacked } from './packed-files.ts';
import { CONVERSION_KEYS, isInitValue } from './risky-keys.ts';
import { isConfigFile, readRisky, toStored, warmRisky, type RiskyEntries } from './risky-read.ts';
import { rootCommonDir, walkSubmodules } from './submodule-links.ts';

export { isRiskyConfigKey } from './risky-keys.ts';
export { GitConfigChangedError, GitConfigLimitError, describeGitConfigChanges, type GitConfigScope } from './config-result.ts';

/** Giá trị dễ chứa bí mật: `isSecretGitConfigKey` của contracts (so không phân biệt hoa thường, #234, #245). */
export const isSecretConfigKey = isSecretGitConfigKey;

/**
 * Ảnh chụp và kết quả so có schema ở contracts (`git-config-snapshot.ts`): ảnh chụp là dữ liệu thuần (JSON được), bên gọi
 * giữ (`workspace_json.gitConfig`), không ghi vào cây hay gitdir.
 */
export type { GitConfigChange, GitConfigEnforceResult, GitConfigFileSnapshot, GitConfigSnapshot, GitConfigValue };

/** Đích của `include.path` / `includeIf.*.path`: `~/` theo thư mục nhà, đường dẫn tương đối theo thư mục của file. */
export function includeTargets(file: string, entries: RiskyEntries): string[] {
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
export async function globalConfigFiles(git: GitClient, signal?: AbortSignalLike): Promise<string[]> {
  const res = await git.run(os.tmpdir(), ['var', 'GIT_CONFIG_GLOBAL'], { signal, okCodes: [0, 1, 128, 129] });
  const listed = res.exitCode === 0 ? res.stdout.split(/\r?\n/).filter((l) => l.trim() !== '') : [];
  if (listed.length > 0) return listed.map((p) => path.normalize(p));
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return [path.join(xdg, 'git', 'config'), path.join(os.homedir(), '.gitconfig')];
}

export interface CaptureGitConfigOptions {
  worktree: string;
  /** Gitdir của worktree từ `addWorktree` / `createSessionWorktree` (không đọc lại file `.git` trong cây). */
  gitDir: string;
  /** File cấu hình toàn cục cần so; bỏ trống = hỏi git. `[]` = không so cấu hình toàn cục. */
  globalFiles?: readonly string[];
  /** File thuộc tính toàn cục / hệ thống cần so; bỏ trống = hỏi git, hoặc không so nếu `globalFiles` được truyền. */
  globalAttributes?: readonly string[];
  /** Muối để băm; mặc định ngẫu nhiên. Ảnh chụp của các lượt chồng nhau dùng chung muối để ghép được mục của nhau. */
  salt?: string;
  signal?: AbortSignalLike;
}

interface ScopedFile {
  file: string;
  scope: GitConfigScope;
}

/**
 * Mục ảnh chụp của các file trong `queue` và mọi file chúng `include`. `infoOwners`: file cấu hình mang nội dung
 * `info/attributes` của thư mục nó. Quá `max` file → `GitConfigLimitError`.
 */
export async function readConfigFiles(
  git: GitClient, queue: ScopedFile[], o: { salt: string; worktree: string; infoOwners: ReadonlySet<string>; max: number; signal?: AbortSignalLike | undefined },
): Promise<{ files: GitConfigFileSnapshot[]; attributes: ScopedFile[]; read: Map<string, RiskyEntries | null>; seen: Set<string> }> {
  const out = { files: [] as GitConfigFileSnapshot[], attributes: [] as ScopedFile[], read: new Map<string, RiskyEntries | null>(), seen: new Set<string>() };
  await warmRisky(git, queue.map((q) => q.file), o.signal);
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const { file, scope } = next;
    if (out.seen.has(file)) continue;
    out.seen.add(file);
    if (out.files.length >= o.max) throw new GitConfigLimitError(file, `Hơn ${o.max} file cấu hình git áp cho worktree (kể cả file include): quá trần của ảnh chụp`);
    const entries = (await readRisky(git, file, o.signal)) ?? {};
    out.read.set(file, entries);
    const stored = { ...toStored(o.salt, entries).stored, ...(o.infoOwners.has(file) ? infoEntry(o.salt, file) : {}) };
    assertFileWithinLimits(file, stored);
    out.files.push({ path: file, scope, exists: fs.existsSync(file), entries: stored });
    queue.push(...includeTargets(file, entries).map((f) => ({ file: f, scope })));
    out.attributes.push(...attributesFileTargets(o.worktree, entries).map((f) => ({ file: f, scope })));
  }
  return out;
}

/** Trạng thái không được lấy làm gốc để so: từ chối chụp. */
function assertUnchanged(bad: readonly ConfigDiff[]): void {
  if (bad.length > 0) throw new GitConfigChangedError({ changes: bad.slice(0, LIMITS.changes).map((d) => ({ file: d.file, scope: d.scope, kind: d.kind, key: d.key, restored: false })) });
}

/**
 * Chụp khoá nguy hiểm trong mọi file cấu hình git áp cho `worktree`: `config` / `config.worktree` của repo (dùng chung
 * với checkout của dev), của worktree và của từng submodule đã khởi tạo, file toàn cục, và các file chúng `include`.
 * Gọi ngay trước mỗi bước agent (sau `submodule update` lúc tạo). `commondir` của gitdir sai, hay submodule có file `.git`
 * không trỏ tới gitdir đã liệt kê (`linkChanges`) → `GitConfigChangedError`;
 * vượt trần của ảnh chụp (`GIT_CONFIG_SNAPSHOT_LIMITS`, vd hơn 512 khoá nguy hiểm trong một file) → `GitConfigLimitError`:
 * không cắt bớt ảnh chụp (review #245).
 */
export async function captureGitConfig(git: GitClient, opts: CaptureGitConfigOptions): Promise<GitConfigSnapshot> {
  const { worktree } = opts;
  assertUnchanged(commonDirChanges(opts.gitDir, []));
  // Git mở các file này ở mọi lệnh; pipe hay thiết bị thì lệnh đầu tiên đã treo.
  const common = rootCommonDir(opts.gitDir) ?? opts.gitDir;
  for (const f of [path.join(common, 'config'), path.join(common, 'config.worktree'), path.join(opts.gitDir, 'config.worktree')]) {
    if (fs.existsSync(f) && !isConfigFile(f)) throw new GitConfigLimitError(f, `${f} không phải file cấu hình git đọc được: xoá hoặc sửa rồi chạy lại`);
  }
  const walk = await walkSubmodules(git, worktree, opts.gitDir, opts.signal);
  const loc = await configLocations(git, worktree, opts.gitDir, walk.submodules, opts.signal);
  if (loc.modulesDirs.length > LIMITS.modulesDirs) {
    throw new GitConfigLimitError('', `Worktree có ${loc.modulesDirs.length} gitdir submodule, quá trần ${LIMITS.modulesDirs} của ảnh chụp cấu hình git`);
  }
  const globals = opts.globalFiles ? opts.globalFiles.map((p) => path.normalize(p)) : await globalConfigFiles(git, opts.signal);
  const defaults = opts.globalAttributes?.map((p) => path.normalize(p)) ?? (opts.globalFiles ? [] : await defaultAttributesFiles(pinGit(git, worktree, opts.gitDir, rootCommonDir(opts.gitDir)), worktree, opts.signal));
  // File include kế thừa phạm vi của file include nó; file vừa của repo vừa toàn cục → `repo` (xếp trước).
  const queue: ScopedFile[] = [
    ...[...loc.files, ...moduleConfigs(loc.modulesDirs)].map((file) => ({ file, scope: 'repo' as const })),
    ...globals.map((file) => ({ file, scope: 'global' as const })),
  ];
  const salt = opts.salt ?? randomBytes(16).toString('hex');
  const infoOwners = infoConfigs(loc.files, moduleConfigs(loc.modulesDirs));
  const { files, attributes, read, seen } = await readConfigFiles(git, queue, { salt, worktree, infoOwners, max: LIMITS.files, signal: opts.signal });
  assertUnchanged(await linkChanges(walk, (file) => read.get(file) ?? null));
  files.push(...attributesFiles(salt, [...attributes.filter((a) => a.scope === 'repo'), ...attributes, ...defaults.map((file) => ({ file, scope: 'global' as const }))], seen));
  if (files.length > LIMITS.files) throw new GitConfigLimitError('', `Hơn ${LIMITS.files} file cấu hình và thuộc tính git áp cho worktree: quá trần của ảnh chụp`);
  const snap = GitConfigSnapshotSchema.safeParse({ worktree, salt, files, modulesDirs: loc.modulesDirs });
  if (!snap.success) throw new GitConfigLimitError('', `Ảnh chụp cấu hình git không hợp lệ: ${snap.error.issues[0]?.message ?? ''}`);
  return snap.data;
}

const sameValues = (a: readonly GitConfigValue[] | undefined, b: readonly GitConfigValue[] | undefined): boolean =>
  (a ?? []).length === (b ?? []).length && (a ?? []).every((v, i) => sameValue(v, (b ?? [])[i] as GitConfigValue));

export type GitConfigDiff = ConfigDiff;

/**
 * Các khoá nguy hiểm khác với ảnh chụp (thêm, đổi, xoá), kể cả trong file cấu hình mới của gitdir dưới `modules/`; file bị
 * xoá → `file`. `seen`: nhận các khoá vừa đọc theo file.
 */
export async function diffGitConfig(git: GitClient, snap: GitConfigSnapshot, signal?: AbortSignalLike, seen?: Map<string, RiskyEntries | null>): Promise<GitConfigDiff[]> {
  const known = new Map(snap.files.filter((f) => !(FILE_KEY in f.entries) && !isPacked(f)).map((f) => [f.path, f]));
  const extra = moduleConfigs(snap.modulesDirs).filter((p) => !known.has(p));
  const changes: ConfigDiff[] = [];
  const legacy = isLegacySnapshot(snap);
  await warmRisky(git, [...known.keys(), ...extra], signal);
  for (const file of [...known.keys(), ...extra]) {
    const orig = known.get(file);
    const scope: GitConfigScope = orig?.scope ?? 'repo';
    const read = await readRisky(git, file, signal);
    seen?.set(file, read);
    if ((read === null && orig?.exists === true) || (read !== null && '' in read)) {
      changes.push({ file, scope, kind: 'file', key: '' });
      continue;
    }
    const before = orig?.entries ?? {};
    const now = toStored(snap.salt, read ?? {}).stored;
    for (const key of new Set([...Object.keys(before), ...Object.keys(now)])) {
      if (isAttributeKey(key)) continue;
      if (sameValues(before[key], now[key]) || (legacy && before[key] === undefined && isInitValue(key, now[key]))) continue;
      const kind: GitConfigChangeKind = before[key] === undefined ? 'added' : now[key] === undefined ? 'removed' : 'changed';
      changes.push({ file, scope, kind, key, ...(now[key] !== undefined ? { now: now[key] } : {}) });
    }
  }
  return [...changes, ...diffAttributes(snap)];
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
  const legacy = isLegacySnapshot(snap);
  const current = new Map<string, Map<string, string>>();
  const drivers = new Map<string, { file: string; name: string }>();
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
    if (isAttributeKey(key)) {
      restoreAttributes(snap, file, key);
      continue;
    }
    // Ảnh chụp cũ không ghi các khoá này: có thể là của dev, chỉ báo.
    if (legacy && CONVERSION_KEYS.some((re) => re.test(key))) continue;
    const orig = known.get(file);
    if (key === '') {
      if (orig?.exists !== true) fs.rmSync(file, { force: true });
      continue;
    }
    const now = (await realKeys(file)).get(key);
    // exit 5 = khoá không có.
    if (now !== undefined) await git.run(os.tmpdir(), ['config', '--file', file, '--unset-all', now], { signal, okCodes: [0, 5] });
    const values = orig?.entries[key] ?? [];
    const driver = /^filter\.(.+)\.(clean|smudge|process)$/.exec(key)?.[1];
    if (driver !== undefined && values.length === 0) drivers.set(`${file}\0${driver}`, { file, name: driver });
    if (values.some((v) => typeof v !== 'string') || key.includes('.sha256:')) continue;
    for (const v of values) await git.run(os.tmpdir(), ['config', '--file', file, '--add', key, v as string], { signal });
  }
  // Filter vừa gỡ hết lệnh mà còn `required` thì mọi `git add` file dùng nó đều lỗi: gỡ nốt.
  for (const { file, name } of drivers.values()) {
    const now = (await readRisky(git, file, signal)) ?? {};
    if (['clean', 'smudge', 'process'].some((k) => `filter.${name}.${k}` in now)) continue;
    await git.run(os.tmpdir(), ['config', '--file', file, '--unset-all', `filter.${name}.required`], { signal, okCodes: [0, 5] });
  }
}

export interface EnforceGitConfigRequest {
  snapshot: GitConfigSnapshot;
  /** Gitdir đã ghim của worktree: kiểm `commondir` của nó. */
  gitDir: string;
  /** Chỉ so và báo, không ghi gì (mọi thay đổi `restored: false`). */
  readOnly?: boolean;
  signal?: AbortSignalLike;
}

/**
 * Gọi sau mỗi bước agent, trước mọi lệnh git khác của engine trên worktree. Kiểm `commondir` (gitdir đã ghim và gitdir
 * submodule), so khoá nguy hiểm, khôi phục những gì khôi phục được (config repo), rồi kiểm submodule nào cũng đi vào gitdir
 * vừa so (`submoduleChanges`, chỉ báo). Trả kết quả có cấu trúc (`GitConfigEnforceResult` của contracts: từng thay đổi, đã khôi
 * phục chưa; hơn 512 thay đổi → `truncated`). Không ném vì có thay đổi; `changes` rỗng = không đổi. Lỗi khác (git không
 * chạy được) vẫn ném.
 */
export async function enforceGitConfig(git: GitClient, req: EnforceGitConfigRequest): Promise<GitConfigEnforceResult> {
  const { gitDir, signal } = req;
  let snap = req.snapshot;
  let common: ConfigDiff[];
  try {
    common = commonDirChanges(gitDir, snap.modulesDirs);
  } catch (e) {
    if (!(e instanceof ModuleDirsError)) throw e;
    // `submoduleChanges` báo chỗ không liệt kê được; ở đây vẫn so và khôi phục các file đã biết.
    snap = { ...snap, modulesDirs: [] };
    common = commonDirChanges(gitDir, []);
  }
  // `commondir` sai thì đọc config qua git cũng sai chỗ: sửa nó trước, rồi mới so.
  if (req.readOnly !== true) for (const c of common) restoreCommonDir(gitDir, c);
  let entries = new Map<string, RiskyEntries | null>();
  const diffs = [...common, ...(await diffGitConfig(git, snap, signal, entries))];
  let left: Set<string> | null = req.readOnly === true ? null : new Set();
  if (diffs.length > 0 && left !== null) {
    try {
      entries = new Map();
      await restoreGitConfig(git, snap, diffs.filter((c) => c.kind !== 'commondir'), signal);
      left = new Set([...commonDirChanges(gitDir, snap.modulesDirs), ...(await diffGitConfig(git, snap, signal, entries))].map(diffId));
    } catch {
      left = null;
    }
  }
  const current = async (file: string): Promise<RiskyEntries | null> => (entries.has(file) ? (entries.get(file) ?? null) : readRisky(git, file, signal));
  // Còn file cấu hình không đọc được thì git của worktree này không chạy được (hay treo): bước dừng rồi, khỏi kiểm tiếp.
  if (diffs.some((c) => c.kind === 'file' && (left === null || left.has(diffId(c))))) return result(diffs, left);
  try {
    diffs.push(...(await submoduleChanges(git, snap.worktree, gitDir, current, signal)));
  } catch (e) {
    // Đã có thay đổi (vd config bị ghi hỏng nên git không chạy được): bước dừng rồi, và lần chụp sau kiểm lại từ đầu.
    if (diffs.length === 0) throw e;
  }
  return result(diffs, left);
}

function result(diffs: readonly ConfigDiff[], left: ReadonlySet<string> | null): GitConfigEnforceResult {
  const changes = diffs.map((d) => toChange(d, left));
  const truncated = changes.length > LIMITS.changes;
  return GitConfigEnforceResultSchema.parse({ changes: changes.slice(0, LIMITS.changes), ...(truncated ? { truncated: true } : {}) });
}
