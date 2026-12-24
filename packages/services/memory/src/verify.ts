// Nhãn "cần xác minh" (F15 R42, R45; T-15-07): ba điều kiện tất định ở commit base của session (= commit cấu hình, 02 §3.9). Chỉ
// là nhãn trên unit, không đổi file memory: `score@1` trừ 2 điểm, `Packer` ghi "cần xác minh" khi chèn. Nhãn không lưu trong index
// (index theo tree hash của kho, nhãn còn theo code ở base) mà phủ lên lúc chọn. Điều kiện Jev `memory.still_valid` ở Phase 3.
import type { IndexSet, MemoryLoadRef, MemoryUnit, RetrievalContext, RetrievalStrategy, Selection, UnitLookup } from '@aidev/contracts';
import type { RepoFiles } from './lint.ts';
import { type FileIndex, fileIndex, Work } from './glob.ts';
import { safeLine } from './text.ts';

/** Hỏi cho một mục: đổi bao nhiêu từ commit mới nhất trong `shas`, trong phạm vi `globs`. */
export interface ChangeQuery { shas: readonly string[]; globs: readonly string[] }
/** `ratio`: số dòng đổi (mỗi file lấy số lớn hơn giữa thêm và bớt) chia tổng số dòng ở `from` (sha đầy đủ) của file khớp `globs`. */
export interface ChangedSince { from: string; ratio: number }

/** Cổng git cho điều kiện "đổi > 50 % số dòng", engine-host cài bằng adapter-git, chỉ đọc. */
export interface VerifyGit {
  /**
   * Hỏi một lượt cho nhiều mục, trả cùng thứ tự. Bỏ sha không có ở repo; không còn sha nào → null. Mục nào không đọc được git thì
   * `Error` ở chỗ của mục đó, các mục khác vẫn có kết quả.
   */
  changedSince(root: string, to: string, items: readonly ChangeQuery[]): Promise<readonly (ChangedSince | null | Error)[]>;
}

export type VerifyMarks = ReadonlyMap<string, { reason: string }>;
export type VerifyMarker = (ref: Pick<MemoryLoadRef, 'root' | 'configSha'>, units: readonly MemoryUnit[]) => Promise<VerifyMarks>;
/** Ngưỡng R42 (đổi quá tỉ lệ này mới tính); số bước so glob mỗi mục; số kết quả nhớ. */
export const VERIFY_LIMITS = { changedRatio: 0.5, work: 1_000_000, cache: 4096 } as const;

const reason = (label: string, items: readonly string[]) =>
  safeLine(`${label}: ${items.slice(0, 3).join(', ')}${items.length > 3 ? ` và ${items.length - 3} mục khác` : ''}`, 200);

/** Kiểm R42 cho từng unit `active` (trừ episode). Kết quả nhớ theo (commit base, phiên bản nguồn, unit); lỗi git không nhớ, unit đó không có nhãn. */
export function createVerifyMarker({ files, git, onError }: { files: RepoFiles; git: VerifyGit; onError?: ((err: unknown) => void) | undefined }): VerifyMarker {
  const cache = new Map<string, { reason: string } | null>();
  let base: { key: string; at: Promise<FileIndex> } | null = null;
  async function check(u: MemoryUnit, { root, configSha }: Pick<MemoryLoadRef, 'root' | 'configSha'>): Promise<{ reason: string } | ChangeQuery | null> {
    const key = `${root}\0${configSha}`;
    if (base?.key !== key) {
      const loading = files(root, configSha).then(fileIndex);
      base = { key, at: loading };
      loading.catch(() => base?.at === loading && (base = null)); // đọc lỗi: lần sau đọc lại
    }
    const at = await base.at;
    const work = new Work(VERIFY_LIMITS.work);
    const gone: string[] = [];
    for (const g of u.paths) if (!(await at.matches(g, work))) gone.push(g);
    if (gone.length > 0) return { reason: reason('Không còn file nào khớp `paths` ở commit base', gone) };
    // Nguồn `wiki` có ở Phase 3 (R6): chưa kiểm.
    const sources = u.provenance.sources ?? [];
    const docs: string[] = [];
    for (const { doc } of sources) if (doc !== undefined && !(await at.matches(doc.replace(/^(?:\.?\/)+/, ''), work))) docs.push(doc);
    if (docs.length > 0) return { reason: reason('Tài liệu nguồn không còn ở commit base', docs) };
    const shas = sources.flatMap((s) => (s.sha === undefined ? [] : [s.sha]));
    return u.paths.length === 0 || shas.length === 0 ? null : { shas, globs: u.paths };
  }

  return async (ref, units) => {
    const wanted = units.filter((u) => u.kind !== 'episode' && u.status === 'active')
      .map((u) => ({ u, key: `${ref.root}\0${ref.configSha}\0${u.provenance.source}\0${u.provenance.version}\0${u.id}` }));
    const found = new Map<string, { reason: string } | null>();
    const failed = (u: MemoryUnit, cause: unknown): void => onError?.(new Error(`memory: không kiểm được "cần xác minh" cho ${u.id}, bỏ nhãn ở lượt này`, { cause }));
    const ask: { u: MemoryUnit; key: string; q: ChangeQuery }[] = [];
    for (const { u, key } of wanted) {
      try {
        const r = cache.get(key) ?? (cache.has(key) ? null : await check(u, ref));
        if (r && 'shas' in r) ask.push({ u, key, q: r });
        else found.set(key, r);
      } catch (err) {
        failed(u, err);
      }
    }
    // Hỏi git một lượt cho mọi mục còn lại: mỗi lệnh git tốn hàng chục ms, hỏi từng mục thì kho lớn mất nhiều giây (T-15-24).
    const answers = ask.length === 0 ? [] : await git.changedSince(ref.root, ref.configSha, ask.map((a) => a.q)).catch((err: unknown) => ask.map(() => new Error('git', { cause: err })));
    ask.forEach(({ u, key }, i) => {
      const a = answers[i] ?? null;
      if (a instanceof Error) failed(u, a);
      else found.set(key, a && a.ratio > VERIFY_LIMITS.changedRatio ? { reason: `File trong \`paths\` đổi ${Math.round(a.ratio * 100)} % số dòng từ ${a.from.slice(0, 7)}` } : null);
    });
    for (const [key, m] of found) cache.set(key, m);
    for (const old of [...cache.keys()].slice(0, -VERIFY_LIMITS.cache)) cache.delete(old);
    return new Map(wanted.flatMap(({ u, key }) => {
      const m = found.get(key);
      return m ? [[u.id, m] as const] : [];
    }));
  };
}

/** `units` có nhãn R42 phủ lên; unit gốc không bị sửa. */
export const withVerify = (units: UnitLookup, marks: VerifyMarks): UnitLookup => (id) => {
  const [u, m] = [units(id), marks.get(id)];
  return u && m ? { ...u, needsVerify: m } : u;
};

/**
 * Chạy chiến lược với nhãn R42, chỉ kiểm mục có thể được chọn: lần đầu không nhãn; nhãn chỉ trừ điểm nên mục ngoài kết quả lần đầu
 * không bao giờ vào. Có nhãn thì chạy lại trên `units` đã phủ; trả cả `units` đó cho `Packer` ghi nhãn khi chèn.
 */
export async function retrieveVerified(
  make: (units: UnitLookup) => RetrievalStrategy, units: UnitLookup, mark: (units: readonly MemoryUnit[]) => Promise<VerifyMarks>,
  ctx: RetrievalContext, indexes: IndexSet, budget: number,
): Promise<{ selection: Selection; units: UnitLookup }> {
  const first = make(units).retrieve(ctx, indexes, budget);
  const marks = await mark(first.items.flatMap((i) => units(i.unitId) ?? []));
  if (marks.size === 0) return { selection: first, units };
  const marked = withVerify(units, marks);
  return { selection: make(marked).retrieve(ctx, indexes, budget), units: marked };
}
