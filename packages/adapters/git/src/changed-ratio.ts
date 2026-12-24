// Tỉ lệ dòng đổi của nhiều bộ glob giữa nhiều commit cũ và một commit (nhãn "cần xác minh", F15 R42, T-15-24): số lệnh git theo độ
// sâu thư mục, không theo số bộ glob. Kết quả giống `git diff --numstat` chia `git grep -c` chạy riêng cho từng bộ.
import { assertFullSha, type GitClient } from './git.ts';
import { type WalkNode, createTreeWalk, nodesUnder, restsOf, sumOver } from './glob-walk.ts';
import { provenCommits } from './proven-objects.ts';
import { countAll } from './scratch-trees.ts';

export interface RatioQuery {
  /** Sha đầy đủ của commit cũ. */
  from: string;
  /** Glob từ gốc repo, mỗi cái đã qua `isPlainGlob`. */
  globs: readonly string[];
}

const itemsOf = (nodes: Iterable<WalkNode>) => [...nodes].flatMap((n) => n.items);

/** Với từng `queries`, cùng thứ tự: số dòng đổi chia số dòng ở `from`; không đổi → 0, `from` không có dòng nào → 1. Lỗi → ném cho cả lượt. */
export async function changedRatios(git: GitClient, root: string, to: string, queries: readonly RatioQuery[]): Promise<number[]> {
  assertFullSha(to);
  const shas = [...new Set([to, ...queries.map((q) => q.from)])];
  const trees = new Map((await provenCommits(git, root, shas)).map((c) => [c.sha, c.tree]));
  const walk = createTreeWalk(git, root);
  const asked = queries.map((q) => {
    const [before, after, rests] = [trees.get(q.from) as string, trees.get(to) as string, restsOf(q.globs)];
    return { before, rests, diff: before === after ? null : walk.root(before, after, rests) };
  });
  const diffs = asked.flatMap((a) => a.diff ?? []);
  await walk.expand(diffs);
  // Chỉ bộ glob có file đổi mới cần tổng số dòng.
  const found = sumOver(() => 1);
  const files = asked.map((a) => (a.diff && found(a.diff) > 0 ? walk.root(a.before, null, a.rests) : null));
  const all = files.flatMap((f) => f ?? []);
  if (all.length === 0) return queries.map(() => 0);
  await walk.expand(all);
  const count = await countAll(git, root, to.length, itemsOf(nodesUnder(diffs)), itemsOf(nodesUnder(all)));
  const [changedIn, linesIn] = [sumOver(count.changed), sumOver(count.lines)];
  return asked.map(({ diff }, i) => {
    const file = files[i];
    const changed = diff && file ? changedIn(diff) : 0;
    if (changed === 0 || !file) return 0;
    const total = linesIn(file);
    return total === 0 ? 1 : changed / total;
  });
}
