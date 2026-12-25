// Mở index memory cho một lượt chọn (F15 R9, R18, R54; T-15-05): với từng nguồn, version đã có thì dùng lại, chưa có thì nạp nguồn và
// dựng. Nguồn hỏng không làm hỏng các nguồn khác và không đụng tới index đang có.
import type { MemoryLoadRef, MemorySource, MemoryUnit, UnitLookup } from '@aidev/contracts';
import { createIndexStore, type MemoryIndexDb } from './index-store.ts';
import { createIndexReader, type IndexId, type MemoryIndexSet } from './index-view.ts';

/** Kết quả của một nguồn. `failed` = không đọc hoặc không dựng được: nguồn không có trong view, **khác** với kho rỗng. */
export type SourceState = { state: 'reused' | 'built'; version: string } | { state: 'failed'; error: unknown };

/** Index mở trên các version cố định; chỉ dùng bên trong hàm truyền cho `open`. */
export interface MemoryView {
  readonly indexes: MemoryIndexSet;
  /** Unit trong index, **không có `body`**: chữ của thân trong index đã gộp dấu; cần toàn văn thì lấy từ `load` của nguồn. */
  readonly unit: UnitLookup;
  /** Theo `id` của nguồn. */
  readonly sources: Readonly<Record<string, SourceState>>;
}

export interface OpenOptions {
  ref: MemoryLoadRef;
  sources: readonly MemorySource[];
  /**
   * Version ghi trong snapshot của session (R54), theo `id` nguồn. Còn trong index → dùng đúng version đó, không hỏi nguồn; không còn →
   * dùng version hiện tại của nguồn (bên gọi so `sources[id].version` để biết).
   */
  versions?: Readonly<Record<string, string>>;
}

export interface MemoryIndexes {
  open<T>(o: OpenOptions, use: (view: MemoryView) => T | Promise<T>): Promise<T>;
}

/** Mọi unit phải cùng nguồn và cùng version: trộn hai version là index sai mà không ai biết. */
function versionOf(source: string, units: readonly MemoryUnit[]): string | undefined {
  const version = units[0]?.provenance.version;
  if (units.some((u) => u.provenance.source !== source || u.provenance.version !== version)) throw new Error(`memory: nguồn ${source} trả unit của nguồn hay phiên bản khác`);
  return version;
}

export function createMemoryIndexes({ db, onError }: { db: MemoryIndexDb; onError?: ((err: unknown) => void) | undefined }): MemoryIndexes {
  const store = createIndexStore(db);

  /** `take` nhận version ngay trong lượt chạy đã kiểm hoặc dựng nó, nên không lần dựng khác nào chen vào xoá được. */
  const prepare = async (source: MemorySource, ref: MemoryLoadRef, want: string | undefined, take: (version: string) => void): Promise<SourceState> => {
    const reuse = (version: string): SourceState | null => {
      if (!store.has(ref.projectId, source.id, version)) return null;
      take(version);
      return { state: 'reused', version };
    };
    const pinned = want === undefined ? null : reuse(want);
    if (pinned) return pinned;
    const current = await source.version(ref);
    const ready = reuse(current);
    if (ready) return ready;
    const units = await source.load(ref);
    // Nguồn có thể đổi giữa `version` và `load`: version ghi trên unit mới là version của nội dung.
    const version = versionOf(source.id, units) ?? current;
    const state = store.write(ref.projectId, source.id, version, units) ? 'built' : 'reused';
    take(version);
    return { state, version };
  };

  return {
    async open({ ref, sources, versions = {} }, use) {
      const [inView, holds, states]: [Map<string, string>, Map<string, () => void>, Record<string, SourceState>] = [new Map(), new Map(), {}];
      const reader = createIndexReader(db, ref.projectId, inView);
      const add = (source: string, version: string): void => {
        const release = store.hold(ref.projectId, source, version);
        holds.get(source)?.();
        holds.set(source, release);
        inView.set(source, version);
        reader.reset();
      };
      const index = (id: IndexId) => ({
        id,
        // Ba index dùng chung bảng nên dựng một lần là đủ cho cả ba; mảng rỗng không cho biết nguồn nào nên không đổi gì.
        build: async (units: readonly MemoryUnit[], version: string) => {
          const source = units[0]?.provenance.source;
          if (source === undefined) return;
          if (versionOf(source, units) !== version) throw new Error(`memory: unit của ${source} không thuộc phiên bản ${version}`);
          store.write(ref.projectId, source, version, units);
          add(source, version);
        },
        query: reader.queries[id],
      });
      try {
        for (const s of sources) {
          try {
            states[s.id] = await prepare(s, ref, versions[s.id], (version) => add(s.id, version));
          } catch (error) {
            states[s.id] = { state: 'failed', error };
            onError?.(new Error(`memory: nguồn ${s.id} hỏng, bỏ qua ở lượt này; index đang có giữ nguyên`, { cause: error }));
          }
        }
        return await use({ indexes: { fts: index('fts'), paths: index('paths'), links: index('links') }, unit: reader.unit, sources: states });
      } finally {
        for (const release of holds.values()) release();
      }
    },
  };
}
