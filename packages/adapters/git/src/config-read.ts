// Đọc `.aidev/` ở commit cấu hình (02 §3.9, F12 R2) — chỉ đọc, không bao giờ đọc working tree. Trả nội dung thô;
// parse YAML do engine-host (adapter không có dep `yaml`), kernel/project trích lệnh cần tin cậy. Mọi object đọc qua
// `proven-objects.ts`: thiếu, hỏng hay sai mã băm thì ném, không coi là không có file.
import { checkBranch, commitOf, hasOrigin } from './fetch.ts';
import { assertFullSha, isFullSha, type GitClient } from './git.ts';
import { TREE_MODE, blobSizes, childrenOf, entryAt, filesUnder, isRegular, proveSizes, readBlobs, type FileEntry } from './proven-objects.ts';
import { decodeUtf8 } from './tree-hash.ts';
import { pathOidAt } from './tree-read.ts';

export const AIDEV_DIR = '.aidev';
/** File cấu hình của nhóm mà app đọc; cùng tên đuôi `.yml` thì không đọc, chỉ biết là có (T-05-67). */
const CONFIG_NAMES = ['checks', 'guards', 'policy', 'project', 'roles'] as const;
/** File cấu hình có lệnh chạy trên máy (check `run` / `setup`, guard `run`, `pr.create`). */
export const TRUST_FILES = ['.aidev/checks.yaml', '.aidev/guards.yaml', '.aidev/project.yaml'] as const;
/** Workflow project (F05 R3): `.aidev/workflows/*.yaml`, chỉ file nằm trực tiếp trong thư mục. */
export const WORKFLOWS_DIR = '.aidev/workflows';
export const MAX_CONFIG_BYTES = 64 * 1024;
const MAX_TREE_FILES = 500;

export interface ConfigTree {
  /** Sha của commit cấu hình. */
  sha: string;
  /** Mọi file dưới `.aidev/` ở commit đó (đường dẫn `/`, tối đa 500). */
  files: string[];
  /** Nội dung thô của `TRUST_FILES` có mặt (≤ 64 KB, file lớn hơn bị bỏ và báo trong `tooLarge`). */
  texts: { path: string; text: string }[];
  /** Nội dung thô của `.aidev/workflows/*.yaml` (≤ 64 KB mỗi file, F05 R3); parse do engine-host. */
  workflows: { path: string; text: string }[];
  /** File bị bỏ vì lớn hơn 64 KB (cả `TRUST_FILES` lẫn workflow). */
  tooLarge: string[];
  /** File trong `.aidev/workflows/` không được đọc vì đuôi `.yml`, hoặc nằm ngoài 500 workflow đầu. */
  notLoaded: { path: string; why: 'yml_extension' | 'over_limit' }[];
}

/** Con trực tiếp của `.aidev/workflows/` có đuôi `ext` (và có tên trước đuôi). */
function hasExt(file: string, ext: '.yaml' | '.yml'): boolean {
  const name = file.slice(WORKFLOWS_DIR.length + 1);
  return name.endsWith(ext) && name.length > ext.length;
}

/** File dưới `dir` ở commit `sha` (sha đầy đủ, khác → `git_failed`; đường dẫn `/`, tối đa `max`). Không đọc working tree. */
export async function listFilesAt(git: GitClient, root: string, sha: string, dir: string, max = MAX_TREE_FILES): Promise<string[]> {
  const e = await entryAt(git, root, sha, dir);
  return e ? (await filesUnder(git, root, { path: dir, mode: e.mode, oid: e.oid }, max)).map((f) => f.path) : [];
}

/** `notFile`: đường dẫn đó là thư mục hay submodule. */
export type FileAt = { text: string } | { tooLarge: true; size: number } | { notFile: true };

const isBlob = (e: { mode: string }): boolean => e.mode.startsWith('1') && e.mode !== '160000';

/** Nội dung các blob theo `oid`, cùng thứ tự; lớn hơn `maxBytes` → không đọc, báo `tooLarge`. */
async function textsOf(git: GitClient, root: string, blobs: readonly { oid: string }[], maxBytes: number): Promise<({ text: string } | { tooLarge: true; size: number })[]> {
  const sizes = await blobSizes(git, root, blobs.map((b) => b.oid));
  const all = blobs.map(({ oid }, i) => ({ oid, bytes: sizes[i] ?? 0 }));
  const small = all.filter((b) => b.bytes <= maxBytes);
  await proveSizes(git, root, all.filter((b) => b.bytes > maxBytes));
  const data = await readBlobs(git, root, small.map((b) => b.oid), small.reduce((n, b) => n + b.bytes, 0));
  const texts = new Map(small.map((b, i) => [b.oid, decodeUtf8(data[i] ?? '')]));
  return all.map(({ oid, bytes }) => {
    const text = texts.get(oid);
    return text === undefined ? { tooLarge: true, size: bytes } : { text };
  });
}

/**
 * Nội dung file ở commit `sha`; commit không có file đó → null; lớn hơn `maxBytes` → không đọc, báo `tooLarge`. Thiếu hay
 * hỏng object trên đường tới file → `RepoObjectError`.
 */
export async function readFileAt(
  git: GitClient,
  root: string,
  sha: string,
  file: string,
  maxBytes = MAX_CONFIG_BYTES,
): Promise<FileAt | null> {
  const e = await entryAt(git, root, sha, file);
  if (e === null) return null;
  const [text = { notFile: true as const }] = isBlob(e) ? await textsOf(git, root, [e], maxBytes) : [];
  return text;
}

/**
 * Workflow project ở commit `sha`: chỉ file thường (mode 100644 / 100755, không symlink) `*.yaml` nằm trực tiếp trong `.aidev/workflows/`,
 * liệt kê riêng để kho `.aidev/memory/**` lớn không đẩy workflow ra khỏi giới hạn 500 file của `files`.
 */
async function workflowEntries(git: GitClient, root: string, sha: string, max: number): Promise<{ load: FileEntry[]; notLoaded: ConfigTree['notLoaded'] }> {
  const dir = await entryAt(git, root, sha, WORKFLOWS_DIR);
  if (dir?.mode !== TREE_MODE) return { load: [], notLoaded: [] };
  const files = (await childrenOf(git, root, WORKFLOWS_DIR, dir.oid)).filter(isRegular);
  const yaml = files.filter((f) => hasExt(f.path, '.yaml'));
  const why = (list: readonly FileEntry[], reason: ConfigTree['notLoaded'][number]['why']) => list.map((f) => ({ path: f.path, why: reason }));
  return { load: yaml.slice(0, max), notLoaded: [...why(files.filter((f) => hasExt(f.path, '.yml')), 'yml_extension'), ...why(yaml.slice(max), 'over_limit')] };
}

/** Đường dẫn các workflow project ở commit `sha` (`workflowEntries`). */
export async function listWorkflowFilesAt(git: GitClient, root: string, sha: string, max = MAX_TREE_FILES): Promise<string[]> {
  return (await workflowEntries(git, root, sha, max)).load.map((f) => f.path);
}

/** Commit để đọc cấu hình: sha đầy đủ là chính nó (commit thiếu thì lỗi khi đọc), tên ref thì `commitOf`. */
export async function configCommitOf(git: GitClient, root: string, ref: string): Promise<string | null> {
  return isFullSha(ref) ? ref : commitOf(git, root, ref);
}

/** `ref` không tồn tại → null. Thiếu hay hỏng object → `RepoObjectError`. */
export async function readConfigTree(git: GitClient, root: string, ref: string): Promise<ConfigTree | null> {
  const sha = await configCommitOf(git, root, ref);
  if (!sha) return null;
  const files = await listFilesAt(git, root, sha, AIDEV_DIR);
  // Hỏi thẳng từng file cấu hình: `files` bị cắt ở 500 file, và `.aidev/memory/` đứng trước `project`, `roles`.
  const listed = new Set(files);
  for (const path of CONFIG_NAMES.flatMap((n) => [`${AIDEV_DIR}/${n}.yaml`, `${AIDEV_DIR}/${n}.yml`])) {
    const e = listed.has(path) ? null : await entryAt(git, root, sha, path);
    if (e && isBlob(e)) files.push(path);
  }
  // Đọc theo đường dẫn, không dựa vào `files` (bị cắt ở 500 file).
  const trust: FileEntry[] = [];
  for (const path of TRUST_FILES) {
    const e = await entryAt(git, root, sha, path);
    if (e && isBlob(e)) trust.push({ path, mode: e.mode, oid: e.oid });
  }
  const { load, notLoaded } = await workflowEntries(git, root, sha, MAX_TREE_FILES);
  const wanted = [...trust, ...load];
  const read = await textsOf(git, root, wanted, MAX_CONFIG_BYTES);
  const out: ConfigTree = { sha, files, texts: [], workflows: [], tooLarge: [], notLoaded };
  wanted.forEach(({ path }, i) => {
    const f = read[i];
    if (f && 'text' in f) (i < trust.length ? out.texts : out.workflows).push({ path, text: f.text });
    else out.tooLarge.push(path);
  });
  return out;
}

export interface TeamConfigCompare {
  /** Commit `origin/<baseBranch>` (bản nhóm); không có remote / chưa fetch → null. */
  teamSha: string | null;
  /** `.aidev/` của commit cấu hình khác bản nhóm → nhãn "cấu hình khác bản nhóm" (02 §3.9). */
  differs: boolean;
}

/** So `.aidev/` của commit cấu hình với bản nhóm ở `origin/<baseBranch>` (so tree hash, không đọc working tree). */
export async function compareTeamConfig(
  git: GitClient,
  req: { repo: string; baseBranch: string; configSha: string },
): Promise<TeamConfigCompare> {
  // Tên base phải là tên branch: `main~1`, `main^` ghép vào ref đọc ra commit khác (review #261) → `git_failed`.
  await checkBranch(git, req.repo, req.baseBranch);
  if (!(await hasOrigin(git, req.repo))) return { teamSha: null, differs: false };
  const teamSha = await commitOf(git, req.repo, `refs/remotes/origin/${req.baseBranch}`);
  if (!teamSha) return { teamSha: null, differs: false };
  return { teamSha, differs: await aidevDiffers(git, req.repo, teamSha, req.configSha) };
}

/** `.aidev/` của hai commit (sha đầy đủ, khác → `git_failed`) khác nhau không (so tree hash, không đọc working tree). */
export async function aidevDiffers(git: GitClient, repo: string, aSha: string, bSha: string): Promise<boolean> {
  assertFullSha(aSha);
  assertFullSha(bSha);
  if (aSha === bSha) return false;
  const [a, b] = await Promise.all([aSha, bSha].map((sha) => pathOidAt(git, repo, sha, AIDEV_DIR)));
  return a !== b;
}
