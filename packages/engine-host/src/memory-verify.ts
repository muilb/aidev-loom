// Cổng `VerifyGit` (F15 R42; T-15-07) bằng git, chỉ đọc, không fetch: commit mới nhất trong `sources[].sha` của mục memory, và tỉ lệ
// dòng đổi của các file khớp `paths` giữa commit đó và commit base (`diff --numstat` + `grep -c` ở commit cũ).
import { type GitClient, parseNumstat } from '@aidev/adapter-git';
import type { VerifyGit } from '@aidev/service-memory';

const HEX = /^[0-9a-f]{7,64}$/;
const FULL = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
/** Không diff ngoài, không textconv (không chạy lệnh do repo cấu hình); đổi tên tính như xoá + thêm. */
const DIFF_FLAGS = ['--no-ext-diff', '--no-textconv', '--no-color', '--no-renames'];

/** Glob của `paths` (chỉ `*`, `?`, `**`; ký tự khác là chữ, kể cả `[id]`) thành pathspec git: `[`, `]`, `\` phải thoát. */
export const globPathspec = (g: string): string => `:(glob)${g.replace(/^(?:\.?\/)+/, '').replace(/[[\]\\]/g, '\\$&')}`;

export function gitVerify(git: GitClient): VerifyGit {
  return {
    async newest(root, shas) {
      const revs = [...new Set(shas)].filter((s) => HEX.test(s)).map((s) => `${s}^{commit}`);
      if (revs.length === 0) return null;
      // Sha không có ở repo bị bỏ (`--ignore-missing`); object không phải commit thì git báo ra stderr và bỏ qua.
      const out = await git.out(root, ['rev-list', '--no-walk=sorted', '--ignore-missing', '--max-count=1', ...revs]);
      return FULL.test(out) ? out : null;
    },
    async changedRatio(root, from, to, globs) {
      if (!FULL.test(from) || !FULL.test(to)) throw new Error(`Không phải sha đầy đủ: ${from}, ${to}`);
      const specs = globs.map(globPathspec);
      const nums = parseNumstat(await git.out(root, ['diff', '--numstat', '-z', ...DIFF_FLAGS, from, to, '--', ...specs]));
      const changed = nums.reduce((n, f) => n + Math.max(f.added ?? 0, f.deleted ?? 0), 0);
      if (changed === 0) return 0;
      // `grep -c ''` đếm số dòng từng file ở `from`; `-I` bỏ file nhị phân như numstat. Exit 1 = không file nào.
      const { stdout } = await git.run(root, ['grep', '-c', '-I', '-z', '-e', '', from, '--', ...specs], { okCodes: [0, 1] });
      const total = stdout.split('\n').reduce((n, line) => n + (Number(line.slice(line.lastIndexOf('\0') + 1)) || 0), 0);
      // Không còn dòng nào ở `from` mà có dòng đổi: cả phạm vi là mới.
      return total === 0 ? 1 : changed / total;
    },
  };
}
