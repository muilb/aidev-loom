// Đọc `.aidev/` ở commit cấu hình (02 §3.9, F12 R2) — chỉ đọc, không bao giờ đọc working tree. Trả nội dung thô;
// parse YAML do engine-host (adapter không có dep `yaml`), kernel/project trích lệnh cần tin cậy.
import type { GitClient } from './git.ts';

export const AIDEV_DIR = '.aidev';
/** File cấu hình có lệnh chạy trên máy (check `run` / `setup`, guard `run`). */
export const TRUST_FILES = ['.aidev/checks.yaml', '.aidev/guards.yaml'] as const;
const MAX_CONFIG_BYTES = 64 * 1024;

export interface ConfigTree {
  /** Sha của commit cấu hình. */
  sha: string;
  /** Mọi file dưới `.aidev/` ở commit đó (đường dẫn `/`, tối đa 500). */
  files: string[];
  /** Nội dung thô của `TRUST_FILES` có mặt (≤ 64 KB, file lớn hơn bị bỏ và báo trong `tooLarge`). */
  texts: { path: string; text: string }[];
  tooLarge: string[];
}

/** `ref` không tồn tại → null. */
export async function readConfigTree(git: GitClient, root: string, ref: string): Promise<ConfigTree | null> {
  if (ref.startsWith('-')) return null;
  const res = await git.run(root, ['rev-parse', '--verify', '-q', `${ref}^{commit}`], { okCodes: [0, 1, 128] });
  if (res.exitCode !== 0) return null;
  const sha = res.stdout.trim();
  const list = await git.out(root, ['ls-tree', '-r', '-z', '--name-only', sha, '--', AIDEV_DIR]);
  const files = list.split('\0').filter((f) => f.length > 0).slice(0, 500);
  const texts: ConfigTree['texts'] = [];
  const tooLarge: string[] = [];
  for (const path of TRUST_FILES) {
    if (!files.includes(path)) continue;
    const size = Number(await git.out(root, ['cat-file', '-s', `${sha}:${path}`]));
    if (size > MAX_CONFIG_BYTES) {
      tooLarge.push(path);
      continue;
    }
    texts.push({ path, text: (await git.run(root, ['cat-file', 'blob', `${sha}:${path}`])).stdout });
  }
  return { sha, files, texts, tooLarge };
}
