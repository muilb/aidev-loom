// Chụp và so file thuộc tính git nằm ngoài cây quanh bước agent (02 §6.4, F10 R2b): thuộc tính quyết định git chuyển đổi
// file thế nào lúc so và lúc commit, và các file này không nằm trong commit nên `cleanTree` không có gì để đối chiếu.
//
// Ghi trong `GitConfigFileSnapshot` sẵn có (contracts không đổi), bằng hai khoá không trùng khoá config nào (khoá config
// luôn có dấu chấm):
// - `INFO_KEY`: `info/attributes` cạnh file cấu hình đó. Gắn vào một file cấu hình của mỗi gitdir / thư mục chung, không
//   thêm mục file: repo nhiều submodule không chạm trần số file, và lượt chồng nhau của nhiều session dùng chung ảnh chụp
//   gốc theo file cấu hình thì cũng dùng chung phần này (`engine-host/git-config-repo.ts`).
// - `FILE_KEY`: chính file đó là file thuộc tính (đích của `core.attributesFile`, file toàn cục mặc định, file hệ thống).
// Giá trị thứ nhất là nội dung file; `''` là không có file (hay file rỗng, git coi như nhau). Dài quá trần hay không phải
// UTF-8 → chỉ băm. Giá trị thứ hai là loại file lúc chụp, để biết có đặt lại được không (`fileKind`). Khoá luôn được ghi,
// kể cả khi không có file: ảnh chụp không có khoá nào như vậy là ảnh chụp cũ (`isLegacySnapshot`).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AbortSignalLike, GitConfigFileSnapshot, GitConfigSnapshot, GitConfigValue } from '@aidev/contracts';
import { LIMITS, saltedHash, sameValue, type ConfigDiff, type GitConfigScope } from './config-result.ts';
import type { GitClient } from './git.ts';
import { entryAt } from './gitlink-dir.ts';

export const INFO_KEY = 'info/attributes';
export const FILE_KEY = 'attributes';
export const isAttributeKey = (key: string): boolean => key === INFO_KEY || key === FILE_KEY;

/** File thuộc tính mà khoá `key` trong mục của `file` nói tới. */
const target = (file: string, key: string): string => (key === INFO_KEY ? path.join(path.dirname(file), 'info', 'attributes') : file);

/** Git bỏ qua file thuộc tính lớn hơn mức này. */
const MAX_BYTES = 100 * 1024 * 1024;

function content(salt: string, file: string): GitConfigValue {
  let data: Buffer;
  try {
    const st = fs.statSync(file);
    // Không mở pipe / thiết bị (đọc sẽ treo) hay file quá lớn.
    if (!st.isFile() || st.size > MAX_BYTES) return { sha256: saltedHash(salt, `không đọc: ${st.isFile() ? 'quá lớn' : 'không phải file'}`) };
    data = fs.readFileSync(file);
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? 'lỗi';
    return code === 'ENOENT' || code === 'ENOTDIR' ? '' : { sha256: saltedHash(salt, `không đọc được: ${code}`) };
  }
  const text = data.toString('utf8');
  return text.length <= LIMITS.value && Buffer.from(text, 'utf8').equals(data) ? text : { sha256: saltedHash(salt, data.toString('latin1')) };
}

/** `none`; `link` (symlink, hay file có hard link khác); `file <quyền, bát phân>`. */
function fileKind(file: string): string {
  const st = entryAt(file);
  if (st === null) return 'none';
  return st === 'error' || !st.isFile() || st.nlink > 1 ? 'link' : `file ${(st.mode & 0o777).toString(8)}`;
}

const values = (salt: string, file: string): GitConfigValue[] => [content(salt, file), fileKind(file)];

/** Phần thêm vào mục của một file cấu hình cho `info/attributes` cạnh nó. */
export const infoEntry = (salt: string, configFile: string): Record<string, GitConfigValue[]> => ({ [INFO_KEY]: values(salt, target(configFile, INFO_KEY)) });

/** Mục của các file thuộc tính ngoài gitdir; file đã có mục (`seen`) thì bỏ qua, phạm vi lấy theo lần đầu gặp. */
export function attributesFiles(salt: string, list: readonly { file: string; scope: GitConfigScope }[], seen: Set<string>): GitConfigFileSnapshot[] {
  const fresh = list.filter(({ file }) => !seen.has(file) && seen.add(file));
  return fresh.map(({ file, scope }) => ({ path: file, scope, exists: fs.existsSync(file), entries: { [FILE_KEY]: values(salt, file) } }));
}

/** Đích của `core.attributesFile` trong các khoá đọc được của một file; đường dẫn tương đối theo gốc cây, như git. */
export function attributesFileTargets(worktree: string, entries: Readonly<Record<string, readonly string[]>>): string[] {
  const set = Object.entries(entries).flatMap(([k, v]) => (k.toLowerCase() === 'core.attributesfile' ? v : []));
  return set.filter((v) => v !== '').map((v) => path.normalize(v.startsWith('~/') ? path.join(os.homedir(), v.slice(2)) : path.resolve(worktree, v)));
}

/**
 * File thuộc tính toàn cục và hệ thống mà git dùng cho `worktree` (`git var`, git ≥ 2.41; `git` đã ghim vào gitdir). Git cũ
 * hơn → vị trí mặc định.
 */
export async function defaultAttributesFiles(git: GitClient, worktree: string, signal?: AbortSignalLike): Promise<string[]> {
  const ask = async (name: string): Promise<string[] | null> => {
    const res = await git.run(worktree, ['var', name], { signal, okCodes: [0, 1, 128, 129] });
    const line = res.stdout.replace(/\r?\n$/, '');
    return res.exitCode === 0 && line !== '' ? [path.resolve(worktree, line)] : null;
  };
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  const global = (await ask('GIT_ATTR_GLOBAL')) ?? [path.join(xdg, 'git', 'attributes')];
  return [...global, ...((await ask('GIT_ATTR_SYSTEM')) ?? (await systemFallback(git, worktree, signal)))];
}

/** Windows: `etc/gitattributes` nằm trong thư mục cài git, tìm từ `--exec-path` (`<cài>/mingw64/libexec/git-core`). */
async function systemFallback(git: GitClient, worktree: string, signal?: AbortSignalLike): Promise<string[]> {
  if (process.platform !== 'win32') return ['/etc/gitattributes'];
  const exec = path.normalize(await git.out(worktree, ['--exec-path'], { signal }));
  return ['../..', '../../..'].map((up) => path.join(exec, up, 'etc', 'gitattributes'));
}

/** Thư mục là gitdir (đủ để git nhận), không phải nhánh ref trùng tên. */
const isGitDir = (dir: string): boolean => ['HEAD', 'objects', 'refs'].every((n) => fs.existsSync(path.join(dir, n)));

/** File cấu hình mang `INFO_KEY`: file đầu của mỗi thư mục chung / gitdir (`own`), và `config` của gitdir dưới `modules/`. */
export function infoConfigs(own: readonly string[], modules: readonly string[]): Set<string> {
  const byDir = new Map<string, string>();
  for (const f of [...own, ...modules.filter((m) => isGitDir(path.dirname(m)))]) if (!byDir.has(path.dirname(f))) byDir.set(path.dirname(f), f);
  return new Set(byDir.values());
}

/** Mọi gitdir dưới các thư mục `modules/` (tên submodule có thể có `/`, submodule lồng nằm trong `modules/` của nó). */
function moduleGitDirs(modulesDirs: readonly string[]): string[] {
  const found: string[] = [];
  const walk = (dir: string, depth: number): void => {
    let ents: fs.Dirent[];
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    const own = isGitDir(dir);
    if (own) found.push(path.normalize(dir));
    if (depth === 0) return;
    for (const e of ents) if (e.isDirectory() && !(own && ['objects', 'refs', 'logs', 'info', 'hooks'].includes(e.name))) walk(path.join(dir, e.name), depth - 1);
  };
  for (const d of modulesDirs) walk(d, 32);
  return found;
}

/**
 * Ảnh chụp tạo trước khi có phần thuộc tính (còn lưu trong DB khi engine dừng giữa lượt agent). Không biết trước lượt đó
 * các file / khoá thuộc tính ra sao: có gì thì báo để dev xem (`restored: false`), không xoá vì có thể là của dev.
 */
export const isLegacySnapshot = (snap: GitConfigSnapshot): boolean => snap.files.length > 0 && !snap.files.some((f) => Object.entries(f.entries).some(([k, v]) => isAttributeKey(k) && v.length > 1));

/** Khoá thuộc tính của một mục; ảnh chụp cũ: `info/attributes` cạnh `config` của một gitdir. */
function keyOf(f: GitConfigFileSnapshot, legacy: boolean): string | undefined {
  if (legacy) return path.basename(f.path) === 'config' && isGitDir(path.dirname(f.path)) ? INFO_KEY : undefined;
  return Object.keys(f.entries).find(isAttributeKey);
}

/** File thuộc tính khác ảnh chụp, kể cả trong gitdir mới dưới `modules/`. `file` là mục trong ảnh chụp, không phải đích. */
export function diffAttributes(snap: GitConfigSnapshot): ConfigDiff[] {
  const legacy = isLegacySnapshot(snap);
  const pairs = snap.files.map((f) => ({ file: f.path, scope: f.scope, key: keyOf(f, legacy), before: f.entries }));
  const known = new Set(pairs.filter((p) => p.key !== undefined).map((p) => p.file));
  for (const dir of moduleGitDirs(snap.modulesDirs)) {
    const file = path.join(dir, 'config');
    if (!known.has(file)) pairs.push({ file, scope: 'repo', key: INFO_KEY, before: {} });
  }
  const out: ConfigDiff[] = [];
  for (const { file, scope, key, before } of pairs) {
    if (key === undefined) continue;
    const old = before[key]?.[0] ?? '';
    const now = content(snap.salt, target(file, key));
    if (sameValue(old, now)) continue;
    const kind = old === '' ? 'added' : now === '' ? 'removed' : 'changed';
    out.push({ file, scope, kind, key, ...(now === '' ? {} : { now: [now] }) });
  }
  return out;
}

const realPath = (p: string): string => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
};

/** `file` nằm trong worktree, kể cả khi viết đường dẫn kiểu khác (link ở thư mục cha, tên ngắn của Windows). */
function inWorktree(worktree: string, file: string): boolean {
  const rel = path.relative(realPath(worktree), path.join(realPath(path.dirname(file)), path.basename(file)));
  return rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel);
}

/**
 * Đặt lại một file thuộc tính về nội dung (và quyền) lúc chụp. Không đụng gì, nên bên gọi so lại vẫn thấy khác và báo chưa
 * khôi phục, khi:
 * - Lúc chụp là link (hay có hard link): nội dung nằm ở file dùng chung, ghi lại tại đây chỉ làm mất link.
 * - Không rõ lúc chụp là gì (ảnh chụp cũ), hay chỉ có băm của nội dung.
 * - File nằm trong worktree (`core.attributesFile` tương đối, kể cả file đã track): agent được sửa cây nên không ghi đè việc
 *   của nó, nhưng vẫn báo. `cleanTree` không thay được phép báo này: nó so file đó sau chuyển đổi của git, theo thuộc tính
 *   mà chính file đó đặt, và không thấy file chưa track.
 * - `info` là link sang thư mục khác.
 */
export function restoreAttributes(snap: GitConfigSnapshot, file: string, key: string): void {
  const orig = snap.files.find((f) => f.path === file);
  // Mục không có trong ảnh chụp: gitdir mới, lúc chụp chưa có file nào.
  const [old = '', kind = orig === undefined ? 'none' : 'link'] = orig?.entries[key] ?? [];
  const to = target(file, key);
  if (typeof old !== 'string' || typeof kind !== 'string' || kind === 'link' || inWorktree(snap.worktree, to)) return;
  if (key === INFO_KEY && fs.lstatSync(path.dirname(to), { throwIfNoEntry: false })?.isSymbolicLink() === true) return;
  // Lúc chụp không phải link. Gỡ trước khi ghi: không ghi xuyên qua link agent đặt.
  fs.rmSync(to, { force: true });
  if (old === '') return;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(to, old, { mode: 0o600 });
  fs.chmodSync(to, Number.parseInt(kind.replace('file ', ''), 8));
}
