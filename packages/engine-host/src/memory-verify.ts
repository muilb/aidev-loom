// Cổng `VerifyGit` (F15 R42; T-15-07, T-15-24) bằng git, chỉ đọc, không fetch: commit mới nhất trong `sources[].sha` của mục memory,
// và tỉ lệ dòng đổi của các file khớp `paths` giữa commit đó và commit base. Nhiều mục thì hỏi git chung một lượt; ít mục, glob mà
// git hiểu khác, hay lượt chung bị lỗi thì hỏi riêng từng mục (`diff --numstat` + `grep -c` ở commit cũ).
import { changedRatios, type GitClient, isPlainGlob, parseNumstat } from '@aidev/adapter-git';
import type { ChangedSince, ChangeQuery, VerifyGit } from '@aidev/service-memory-retrieval';

const HEX = /^[0-9a-f]{7,64}$/;
const FULL = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
/** Không diff ngoài, không textconv (không chạy lệnh do repo cấu hình); đổi tên tính như xoá + thêm. */
const DIFF_FLAGS = ['--no-ext-diff', '--no-textconv', '--no-color', '--no-renames'];
/** Từ số mục này mới hỏi chung: một lượt chung tốn khoảng chục lệnh git, hỏi riêng tốn 3 lệnh mỗi mục. */
export const BATCH_FROM = 5;
/** Số mục hỏi riêng cùng lúc. */
const LANES = 4;

/** Glob của `paths` (chỉ `*`, `?`, `**`; ký tự khác là chữ, kể cả `[id]`) thành pathspec git. `[` viết `[[]`: git trên Windows đổi `\\` thành `/`. */
export const globPathspec = (g: string): string => `:(glob)${g.replace(/^(?:\.?\/)+/, '').replace(/\\/g, '\\\\').replace(/\[/g, '[[]')}`;

const revsOf = (shas: readonly string[]): string[] => [...new Set(shas)].filter((s) => HEX.test(s)).map((s) => `${s}^{commit}`);

/** Sha đầy đủ của commit có ngày commit mới nhất trong `shas`, bỏ sha không có ở repo; null = không còn cái nào. */
export async function newestOf(git: GitClient, root: string, shas: readonly string[]): Promise<string | null> {
  const revs = revsOf(shas);
  if (revs.length === 0) return null;
  // Sha không có ở repo bị bỏ (`--ignore-missing`); object không phải commit thì git báo ra stderr và bỏ qua.
  const out = await git.out(root, ['rev-list', '--no-walk=sorted', '--ignore-missing', '--max-count=1', ...revs]);
  return FULL.test(out) ? out : null;
}

/** Số dòng đổi từ `from` tới `to` (mỗi file lấy số lớn hơn giữa thêm và bớt) chia tổng số dòng ở `from` của file khớp `globs`. */
export async function ratioOf(git: GitClient, root: string, from: string, to: string, globs: readonly string[]): Promise<number> {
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
}

/** `newestOf` cho nhiều mục bằng hai lệnh git; cùng ngày thì lấy sha đứng trước, như git. */
async function newestOfEach(git: GitClient, root: string, items: readonly ChangeQuery[]): Promise<(string | null)[]> {
  const names = [...new Set(items.flatMap((i) => revsOf(i.shas)))];
  if (names.length === 0) return items.map(() => null);
  const found = (await git.run(root, ['cat-file', '--batch-check', '--buffer'], { stdin: names.map((n) => `${n}\n`).join('') })).stdout.split('\n');
  const oids = new Map(names.flatMap((n, i) => {
    const oid = /^([0-9a-f]+) commit \d+$/.exec(found[i] ?? '')?.[1];
    return oid === undefined ? [] : [[n, oid] as const];
  }));
  const wanted = items.map((i) => [...new Set(revsOf(i.shas).flatMap((n) => oids.get(n) ?? []))]);
  const many = [...new Set(wanted.filter((w) => w.length > 1).flat())];
  const dated = many.length === 0 ? '' : await git.out(root, ['rev-list', '--no-walk=unsorted', '--timestamp', '--stdin'], { stdin: many.map((o) => `${o}\n`).join('') });
  const dates = new Map(dated.split('\n').map((l) => l.split(' ')).map(([at, oid = '']) => [oid, Number(at)]));
  const dateOf = (oid: string): number => {
    const at = dates.get(oid);
    if (at === undefined) throw new Error(`git rev-list không trả ngày của ${oid}`);
    return at;
  };
  return wanted.map(([first, ...rest]) => (first === undefined ? null : rest.reduce((best, o) => (dateOf(o) > dateOf(best) ? o : best), first)));
}

type Answer = ChangedSince | null;

/** Hỏi riêng từng mục, tối đa `LANES` mục cùng lúc; lỗi của mục nào chỉ ở mục đó. */
async function oneByOne(git: GitClient, root: string, to: string, items: readonly ChangeQuery[]): Promise<(Answer | Error)[]> {
  const out: (Answer | Error)[] = [];
  const todo = items.entries();
  const ask = async ({ shas, globs }: ChangeQuery): Promise<Answer> => {
    const from = await newestOf(git, root, shas);
    return from === null ? null : { from, ratio: from === to ? 0 : await ratioOf(git, root, from, to, globs) };
  };
  await Promise.all(Array.from({ length: LANES }, async () => {
    for (const [i, q] of todo) out[i] = await ask(q).catch((err: unknown) => (err instanceof Error ? err : new Error(String(err))));
  }));
  return out;
}

async function together(git: GitClient, root: string, to: string, items: readonly ChangeQuery[]): Promise<Answer[]> {
  const from = await newestOfEach(git, root, items);
  const asked = items.flatMap(({ globs }, i) => (from[i] ? [{ from: from[i], globs }] : []));
  const ratios = (await changedRatios(git, root, to, asked)).values();
  return from.map((f) => (f === null ? null : { from: f, ratio: ratios.next().value as number }));
}

/** `onError`: báo khi lượt chung lỗi và phải hỏi riêng (kết quả vẫn đúng, chỉ chậm). */
export function gitVerify(git: GitClient, onError?: (err: unknown) => void): VerifyGit {
  return {
    async changedSince(root, to, items) {
      const plain = items.filter((q) => q.globs.every(isPlainGlob));
      if (plain.length < BATCH_FROM) return oneByOne(git, root, to, items);
      const isPlain = new Set(plain);
      const odd = items.filter((q) => !isPlain.has(q));
      // Một object hỏng làm hỏng cả lượt chung: hỏi riêng để chỉ mục chạm tới nó bị lỗi.
      const alone = (err: unknown): Promise<(Answer | Error)[]> => {
        onError?.(new Error('memory: không kiểm chung được "cần xác minh", hỏi git riêng từng mục', { cause: err }));
        return oneByOne(git, root, to, plain);
      };
      const [a, b] = await Promise.all([together(git, root, to, plain).catch(alone), oneByOne(git, root, to, odd)]);
      const [answers, others] = [a.values(), b.values()];
      return items.map((q) => (isPlain.has(q) ? answers : others).next().value as Answer | Error);
    },
  };
}
