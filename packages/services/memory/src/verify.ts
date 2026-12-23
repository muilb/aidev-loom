// Nhãn "cần xác minh" (F15 R42, R45; T-15-07): ba điều kiện tất định ở commit base của session (= commit cấu hình, 02 §3.9). Chỉ
// là nhãn trên unit, không đổi file memory: `score@1` trừ 2 điểm, `Packer` ghi "cần xác minh" khi chèn. Nhãn không lưu trong index
// (index theo tree hash của kho, nhãn còn theo code ở base) mà phủ lên lúc chọn. Điều kiện Jev `memory.still_valid` ở Phase 3.
import type { IndexSet, MemoryLoadRef, MemoryUnit, RetrievalContext, RetrievalStrategy, Selection, UnitLookup } from '@aidev/contracts';
import type { RepoFiles } from './lint.ts';
import { type FileIndex, fileIndex, Work } from './path-glob.ts';
import { safeLine } from './text.ts';

/** Cổng git cho điều kiện "đổi > 50 % số dòng", engine-host cài bằng adapter-git, chỉ đọc. Không đọc được → ném. */
export interface VerifyGit {
  /** Sha đầy đủ của commit có ngày commit mới nhất trong `shas`, bỏ sha không có ở repo; null = không còn cái nào. */
  newest(root: string, shas: readonly string[]): Promise<string | null>;
  /** Số dòng đổi từ `from` tới `to` (mỗi file lấy số lớn hơn giữa thêm và bớt) chia tổng số dòng ở `from` của file khớp `globs`. */
  changedRatio(root: string, from: string, to: string, globs: readonly string[]): Promise<number>;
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
  async function check(u: MemoryUnit, { root, configSha }: Pick<MemoryLoadRef, 'root' | 'configSha'>) {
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
    if (u.paths.length === 0 || shas.length === 0) return null;
    const from = await git.newest(root, shas);
    if (from === null || from === configSha) return null;
    const ratio = await git.changedRatio(root, from, configSha, u.paths);
    return ratio > VERIFY_LIMITS.changedRatio ? { reason: `File trong \`paths\` đổi ${Math.round(ratio * 100)} % số dòng từ ${from.slice(0, 7)}` } : null;
  }

  return async (ref, units) => {
    const marks = new Map<string, { reason: string }>();
    for (const u of units) {
      if (u.kind === 'episode' || u.status !== 'active') continue;
      const key = `${ref.root}\0${ref.configSha}\0${u.provenance.source}\0${u.provenance.version}\0${u.id}`;
      try {
        const m = cache.has(key) ? cache.get(key) : await check(u, ref);
        cache.set(key, m ?? null);
        if (m) marks.set(u.id, m);
      } catch (err) {
        onError?.(new Error(`memory: không kiểm được "cần xác minh" cho ${u.id}, bỏ nhãn ở lượt này`, { cause: err }));
      }
    }
    for (const old of [...cache.keys()].slice(0, -VERIFY_LIMITS.cache)) cache.delete(old);
    return marks;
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
