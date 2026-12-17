// Đọc `.aidev/` ở commit cấu hình (02 §3.9, F12 R2) — chỉ đọc, không bao giờ đọc working tree. Trả nội dung thô;
// parse YAML do engine-host (adapter không có dep `yaml`), kernel/project trích lệnh cần tin cậy.
import { commitOf, hasOrigin } from './fetch.ts';
import type { GitClient } from './git.ts';

export const AIDEV_DIR = '.aidev';
/** File cấu hình có lệnh chạy trên máy (check `run` / `setup`, guard `run`). */
export const TRUST_FILES = ['.aidev/checks.yaml', '.aidev/guards.yaml'] as const;
export const MAX_CONFIG_BYTES = 64 * 1024;
const MAX_TREE_FILES = 500;

export interface ConfigTree {
  /** Sha của commit cấu hình. */
  sha: string;
  /** Mọi file dưới `.aidev/` ở commit đó (đường dẫn `/`, tối đa 500). */
  files: string[];
  /** Nội dung thô của `TRUST_FILES` có mặt (≤ 64 KB, file lớn hơn bị bỏ và báo trong `tooLarge`). */
  texts: { path: string; text: string }[];
  tooLarge: string[];
}

/** File dưới `dir` ở commit `sha` (đường dẫn `/`, tối đa `max`). Không đọc working tree. */
export async function listFilesAt(git: GitClient, root: string, sha: string, dir: string, max = MAX_TREE_FILES): Promise<string[]> {
  const list = await git.out(root, ['ls-tree', '-r', '-z', '--name-only', sha, '--', dir]);
  return list.split('\0').filter((f) => f.length > 0).slice(0, max);
}

export type FileAt = { text: string } | { tooLarge: true; size: number };

/** Nội dung file ở commit `sha`; không có → null; lớn hơn `maxBytes` → không đọc, báo `tooLarge`. */
export async function readFileAt(
  git: GitClient,
  root: string,
  sha: string,
  file: string,
  maxBytes = MAX_CONFIG_BYTES,
): Promise<FileAt | null> {
  const spec = `${sha}:${file}`;
  const type = await git.run(root, ['cat-file', '-t', spec], { okCodes: [0, 128] });
  if (type.exitCode !== 0 || type.stdout.trim() !== 'blob') return null;
  const size = Number(await git.out(root, ['cat-file', '-s', spec]));
  if (size > maxBytes) return { tooLarge: true, size };
  return { text: (await git.run(root, ['cat-file', 'blob', spec])).stdout };
}

/** `ref` không tồn tại → null. */
export async function readConfigTree(git: GitClient, root: string, ref: string): Promise<ConfigTree | null> {
  const sha = await commitOf(git, root, ref);
  if (!sha) return null;
  const files = await listFilesAt(git, root, sha, AIDEV_DIR);
  const texts: ConfigTree['texts'] = [];
  const tooLarge: string[] = [];
  for (const path of TRUST_FILES) {
    if (!files.includes(path)) continue;
    const f = await readFileAt(git, root, sha, path);
    if (f === null) continue;
    if ('tooLarge' in f) tooLarge.push(path);
    else texts.push({ path, text: f.text });
  }
  return { sha, files, texts, tooLarge };
}

export interface TeamConfigCompare {
  /** Commit `origin/<baseBranch>` (bản nhóm); không có remote / chưa fetch → null. */
  teamSha: string | null;
  /** `.aidev/` của commit cấu hình khác bản nhóm → nhãn "cấu hình khác bản nhóm" (02 §3.9). */
  differs: boolean;
}

async function aidevTree(git: GitClient, root: string, sha: string): Promise<string> {
  const r = await git.run(root, ['rev-parse', '--verify', '-q', `${sha}:${AIDEV_DIR}`], { okCodes: [0, 1, 128] });
  return r.exitCode === 0 ? r.stdout.trim() : '';
}

/** So `.aidev/` của commit cấu hình với bản nhóm ở `origin/<baseBranch>` (so tree hash, không đọc working tree). */
export async function compareTeamConfig(
  git: GitClient,
  req: { repo: string; baseBranch: string; configSha: string },
): Promise<TeamConfigCompare> {
  if (req.baseBranch.startsWith('-') || !(await hasOrigin(git, req.repo))) return { teamSha: null, differs: false };
  const teamSha = await commitOf(git, req.repo, `refs/remotes/origin/${req.baseBranch}`);
  if (!teamSha) return { teamSha: null, differs: false };
  if (teamSha === req.configSha) return { teamSha, differs: false };
  const [mine, team] = await Promise.all([aidevTree(git, req.repo, req.configSha), aidevTree(git, req.repo, teamSha)]);
  return { teamSha, differs: mine !== team };
}
