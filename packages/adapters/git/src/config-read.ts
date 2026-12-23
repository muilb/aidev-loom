// Đọc `.aidev/` ở commit cấu hình (02 §3.9, F12 R2) — chỉ đọc, không bao giờ đọc working tree. Trả nội dung thô;
// parse YAML do engine-host (adapter không có dep `yaml`), kernel/project trích lệnh cần tin cậy.
import { checkBranch, commitOf, hasOrigin } from './fetch.ts';
import { assertFullSha, type GitClient } from './git.ts';

export const AIDEV_DIR = '.aidev';
/** File cấu hình có lệnh chạy trên máy (check `run` / `setup`, guard `run`). */
export const TRUST_FILES = ['.aidev/checks.yaml', '.aidev/guards.yaml'] as const;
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
  /** File workflow có trong tree mà không đọc được nội dung (object mất khỏi repo); vắng = đọc được hết. */
  unreadableWorkflows?: string[];
}

function isWorkflowFile(file: string): boolean {
  const prefix = `${WORKFLOWS_DIR}/`;
  if (!file.startsWith(prefix)) return false;
  const name = file.slice(prefix.length);
  return name.endsWith('.yaml') && name.length > '.yaml'.length && !name.includes('/');
}

/** File dưới `dir` ở commit `sha` (sha đầy đủ, khác → `git_failed`; đường dẫn `/`, tối đa `max`). Không đọc working tree. */
export async function listFilesAt(git: GitClient, root: string, sha: string, dir: string, max = MAX_TREE_FILES): Promise<string[]> {
  assertFullSha(sha);
  const list = await git.out(root, ['ls-tree', '-r', '-z', '--name-only', sha, '--', dir]);
  return list.split('\0').filter((f) => f.length > 0).slice(0, max);
}

export type FileAt = { text: string } | { tooLarge: true; size: number };

/**
 * Tree của commit `sha` có mục `file` không (chỉ đọc tree, không đọc blob). `readFileAt` trả null cả khi file không có
 * lẫn khi blob mất khỏi `.git/objects`; hàm này phân biệt hai trường hợp đó.
 */
export async function treeHasPath(git: GitClient, root: string, sha: string, file: string): Promise<boolean> {
  assertFullSha(sha);
  return (await git.out(root, ['ls-tree', '-z', sha, '--', file])).length > 0;
}

/** Nội dung file ở commit `sha`; không có → null; lớn hơn `maxBytes` → không đọc, báo `tooLarge`. */
export async function readFileAt(
  git: GitClient,
  root: string,
  sha: string,
  file: string,
  maxBytes = MAX_CONFIG_BYTES,
): Promise<FileAt | null> {
  assertFullSha(sha);
  const spec = `${sha}:${file}`;
  const type = await git.run(root, ['cat-file', '-t', spec], { okCodes: [0, 128] });
  if (type.exitCode !== 0 || type.stdout.trim() !== 'blob') return null;
  const size = Number(await git.out(root, ['cat-file', '-s', spec]));
  if (size > maxBytes) return { tooLarge: true, size };
  return { text: (await git.run(root, ['cat-file', 'blob', spec])).stdout };
}

/**
 * Workflow project ở commit `sha`: chỉ file thường (mode 100644 / 100755, không symlink) `*.yaml` nằm trực tiếp trong `.aidev/workflows/` (ls-tree không đệ quy),
 * liệt kê riêng để kho `.aidev/memory/**` lớn không đẩy workflow ra khỏi giới hạn 500 file của `files`.
 */
export async function listWorkflowFilesAt(git: GitClient, root: string, sha: string, max = MAX_TREE_FILES): Promise<string[]> {
  assertFullSha(sha);
  const list = await git.out(root, ['ls-tree', '-z', sha, '--', `${WORKFLOWS_DIR}/`]);
  return list
    .split('\0')
    .map((entry) => /^100(?:644|755) blob [0-9a-f]+\t(.+)$/s.exec(entry)?.[1] ?? '')
    .filter(isWorkflowFile)
    .slice(0, max);
}

/** `ref` không tồn tại → null. */
export async function readConfigTree(git: GitClient, root: string, ref: string): Promise<ConfigTree | null> {
  const sha = await commitOf(git, root, ref);
  if (!sha) return null;
  const files = await listFilesAt(git, root, sha, AIDEV_DIR);
  const texts: ConfigTree['texts'] = [];
  const tooLarge: string[] = [];
  const workflows: ConfigTree['workflows'] = [];
  const unreadable: string[] = [];
  const read = async (path: string, into: { path: string; text: string }[]): Promise<void> => {
    const f = await readFileAt(git, root, sha, path);
    if (f === null) {
      if (into === workflows) unreadable.push(path);
    } else if ('tooLarge' in f) tooLarge.push(path);
    else into.push({ path, text: f.text });
  };
  // Đọc theo đường dẫn, không dựa vào `files` (bị cắt ở 500 file).
  for (const path of TRUST_FILES) await read(path, texts);
  for (const path of await listWorkflowFilesAt(git, root, sha)) await read(path, workflows);
  return { sha, files, texts, workflows, tooLarge, ...(unreadable.length > 0 ? { unreadableWorkflows: unreadable } : {}) };
}

export interface TeamConfigCompare {
  /** Commit `origin/<baseBranch>` (bản nhóm); không có remote / chưa fetch → null. */
  teamSha: string | null;
  /** `.aidev/` của commit cấu hình khác bản nhóm → nhãn "cấu hình khác bản nhóm" (02 §3.9). */
  differs: boolean;
}

async function aidevTree(git: GitClient, root: string, sha: string): Promise<string> {
  assertFullSha(sha);
  const r = await git.run(root, ['rev-parse', '--verify', '-q', `${sha}:${AIDEV_DIR}`], { okCodes: [0, 1, 128] });
  return r.exitCode === 0 ? r.stdout.trim() : '';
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
  const [a, b] = await Promise.all([aidevTree(git, repo, aSha), aidevTree(git, repo, bSha)]);
  return a !== b;
}
