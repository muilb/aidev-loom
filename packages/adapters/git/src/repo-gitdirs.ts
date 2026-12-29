// Config của các gitdir khác trong cùng repo (F10 R2b, T-10-18): gitdir worktree của session khác và submodule của checkout
// chính nằm chung thư mục `.git` mà agent ghi được. Cùng cách đọc / so / khôi phục như ảnh chụp của chính worktree
// (`config-guard.ts`), gom theo nhóm để bên gọi (`engine-host/git-config-repo.ts`) biết nhóm nào thuộc session đang chạy.
// So theo danh sách gitdir lúc chụp: dev thêm / gỡ submodule, engine tạo / gỡ worktree không phải là thay đổi.
import fs from 'node:fs';
import path from 'node:path';
import { GitConfigChangeSchema, type AbortSignalLike, type GitConfigChange, type GitConfigFileSnapshot, type GitConfigSnapshot } from '@aidev/contracts';
import { isAttributeKey } from './attributes-guard.ts';
import { diffGitConfig, readConfigFiles, restoreGitConfig } from './config-guard.ts';
import { diffId, toChange, type ConfigDiff } from './config-result.ts';
import type { GitClient } from './git.ts';
import { gitDirsUnder, isGitDir, realDir } from './module-dirs.ts';
import { mayRunCommand } from './risky-keys.ts';
import { warmRisky } from './risky-read.ts';
import { commonDirOk, isInside } from './submodule-links.ts';

/**
 * Các nhóm gitdir của repo có thư mục chung `common` (đã realpath): mỗi worktree liên kết một nhóm (`<common>/worktrees/<tên>`
 * và submodule của nó), và `common` cho submodule của checkout chính. Config của chính `common` không thuộc nhóm nào: ảnh
 * chụp của mỗi lượt đã có.
 */
export function gitDirGroups(common: string): string[] {
  const base = path.join(common, 'worktrees');
  const linked = fs.existsSync(base) ? fs.readdirSync(base).map((n) => path.join(base, n)).filter((d) => realDir(d) === d && isGitDir(d)) : [];
  return [common, ...linked];
}

const isMain = (group: string): boolean => path.basename(path.dirname(group)) !== 'worktrees';

export interface GitDirGroup {
  group: string;
  files: GitConfigFileSnapshot[];
}

/**
 * Mục ảnh chụp của từng nhóm: `config`, `config.worktree` (kể cả chưa có file) và `info/attributes` của từng gitdir. Nhóm
 * không đọc được (quá trần, lỗi đĩa) → `onError`; các nhóm khác vẫn chụp.
 */
export async function captureGitDirGroups(git: GitClient, groups: readonly string[], salt: string, onError?: (err: unknown) => void, signal?: AbortSignalLike): Promise<GitDirGroup[]> {
  const listed = groups.flatMap((group) => {
    try {
      return [{ group, ...groupFiles(group) }];
    } catch (err) {
      onError?.(err);
      return [];
    }
  });
  await warmRisky(git, listed.flatMap((l) => l.queue.map((q) => q.file)), signal);
  const out: GitDirGroup[] = [];
  for (const { group, queue, infoOwners } of listed) {
    try {
      out.push({ group, files: (await readConfigFiles(git, queue, { salt, worktree: group, infoOwners, max: Number.POSITIVE_INFINITY, signal })).files });
    } catch (err) {
      onError?.(err);
    }
  }
  return out;
}

/** Mục ảnh chụp của riêng một file cấu hình (không theo include). */
export async function captureConfigFile(git: GitClient, file: string, salt: string, signal?: AbortSignalLike): Promise<GitConfigFileSnapshot | undefined> {
  return (await readConfigFiles(git, [{ file, scope: 'repo' }], { salt, worktree: path.dirname(file), infoOwners: new Set(), max: Number.POSITIVE_INFINITY, signal })).files[0];
}

function groupFiles(group: string): { queue: { file: string; scope: 'repo' }[]; infoOwners: Set<string> } {
  const subs = gitDirsUnder([path.join(group, 'modules')]);
  const own = isMain(group) ? [] : [path.join(group, 'config.worktree')];
  const configs = subs.map((d) => path.join(d, 'config'));
  const queue = [...own, ...configs, ...subs.map((d) => path.join(d, 'config.worktree'))].map((file) => ({ file, scope: 'repo' as const }));
  return { queue, infoOwners: new Set([...own, ...configs]) };
}

/**
 * Submodule của checkout chính là của dev: `git submodule sync`, `git mv`, `git lfs install`, `git config core.autocrlf`…
 * có thể chạy ngay trong lúc agent chạy. Để không làm hỏng việc của dev, ở đây chỉ đặt lại khoá thuộc `mayRunCommand`; còn
 * lại (kể cả `info/attributes`) chỉ báo.
 */
const devOwned = (common: string, d: ConfigDiff): boolean =>
  isInside(path.join(common, 'modules'), d.file) && d.kind !== 'file' && d.kind !== 'commondir' &&
  (d.kind === 'removed' || isAttributeKey(d.key) || !mayRunCommand(d.key, d.now ?? []));

/** File cấu hình trong `files` mà thư mục của nó hiện không phải gitdir (đã bị gỡ, hay thiếu `HEAD`). */
export const filesWithoutGitDir = (common: string, files: readonly GitConfigFileSnapshot[]): GitConfigFileSnapshot[] =>
  files.filter((f) => isInside(common, f.path) && ['config', 'config.worktree'].includes(path.basename(f.path)) && !isGitDir(path.dirname(f.path)));

/**
 * So `files` (từ `captureGitDirGroups`, cùng `salt`) với hiện tại, khôi phục những gì khôi phục được (`readOnly`: không ghi
 * gì), trả từng thay đổi.
 */
export async function enforceGitDirFiles(git: GitClient, o: { common: string; salt: string; files: readonly GitConfigFileSnapshot[]; readOnly?: boolean }, signal?: AbortSignalLike): Promise<GitConfigChange[]> {
  const { common } = o;
  // Gitdir đã bị gỡ hẳn (worktree, submodule không còn) thì thôi; file include ở nơi khác vẫn so.
  const files = o.files.filter((f) => !isInside(common, f.path) || fs.existsSync(path.dirname(f.path)));
  if (files.length === 0) return [];
  // Không có worktree nào ở đây: đường dẫn này chỉ để phần khôi phục biết file nào thuộc cây của agent (không file nào).
  const snap: GitConfigSnapshot = { worktree: path.join(common, 'worktrees', '.'.repeat(3)), salt: o.salt, files: [...files], modulesDirs: [] };
  const dirs = [...new Set(files.map((f) => path.dirname(f.path)))].filter((d) => isInside(common, d));
  const pointers = (): ConfigDiff[] => dirs.filter((d) => !commonDirOk(d, !isInside(path.join(common, 'modules'), d) && path.dirname(d) === path.join(common, 'worktrees')))
    .map((d) => ({ file: path.join(d, 'commondir'), scope: 'repo', kind: 'commondir', key: 'commondir' }));
  // Thư mục còn đó mà git không nhận là gitdir nữa: không lệnh thường nào của dev để lại trạng thái này.
  const broken: ConfigDiff[] = [...new Set(filesWithoutGitDir(common, files).map((f) => path.join(path.dirname(f.path), 'HEAD')))]
    .map((file) => ({ file, scope: 'repo', kind: 'file', key: '' }));
  const diff = async (): Promise<ConfigDiff[]> => [...broken, ...pointers(), ...(await diffGitConfig(git, snap, signal))];
  const diffs = await diff();
  if (diffs.length === 0) return [];
  if (o.readOnly === true) return diffs.map((d) => GitConfigChangeSchema.parse(toChange(d, null)));
  let left: Set<string> | null;
  try {
    for (const d of diffs) if (d.kind === 'commondir') restorePointer(common, d.file);
    await restoreGitConfig(git, snap, diffs.filter((d) => d.kind !== 'commondir' && !broken.includes(d) && !devOwned(common, d)), signal);
    left = new Set((await diff()).map(diffId));
  } catch {
    left = null;
  }
  return diffs.map((d) => GitConfigChangeSchema.parse(toChange(d, left)));
}

/** `commondir`: worktree liên kết → `../..` như git ghi; gitdir submodule không có file này. */
function restorePointer(common: string, file: string): void {
  fs.rmSync(file, { force: true });
  if (path.dirname(path.dirname(file)) === path.join(common, 'worktrees')) fs.writeFileSync(file, '../..\n');
}
