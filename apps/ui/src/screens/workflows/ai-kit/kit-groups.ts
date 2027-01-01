// Nhóm file của kit theo thư mục (F05 R14, AC-05-31; T-05-54), hàm thuần.
import type { RepoSource } from '@aidev/contracts';

export interface KitGroup {
  /** Thư mục tính từ gốc repo; rỗng = gốc. */
  dir: string;
  files: readonly RepoSource[];
}

/** Skill nào cũng có thư mục riêng, nên gom ở `.claude/skills`; file khác theo thư mục chứa nó. */
const folderOf = (path: string): string => /^\.claude\/[^/]+(?=\/)/.exec(path)?.[0] ?? path.slice(0, Math.max(0, path.lastIndexOf('/')));

/** Theo thứ tự engine trả về: lệnh, skill, rồi tài liệu. */
export function groupByFolder(files: readonly RepoSource[]): KitGroup[] {
  const groups = new Map<string, RepoSource[]>();
  for (const f of files) {
    const dir = folderOf(f.path);
    groups.set(dir, [...(groups.get(dir) ?? []), f]);
  }
  return [...groups].map(([dir, list]) => ({ dir, files: list }));
}

/** Chọn sẵn mọi thứ trong `.claude/`: đó là chỗ lệnh và skill của repo nằm. */
export const startingPick = (files: readonly RepoSource[]): ReadonlySet<string> => new Set(files.flatMap((f) => (f.path.startsWith('.claude/') ? [f.path] : [])));
