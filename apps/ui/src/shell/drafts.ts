// Kho bản nháp của cửa sổ (F12 R25; T-12-52): thay đổi chưa lưu của các nhóm có nút "Lưu" nằm ngoài component nên đổi tab,
// đổi project hay qua màn khác không mất. Chỉ ở bộ nhớ của cửa sổ, không ghi ra đĩa. `App` tạo một kho cho mỗi cửa sổ.
// Khoá là đường dẫn: `settings/<danh mục>/<nhóm>`, `projects/<projectId>/<tab>/<nhóm>`. Tiền tố khớp theo từng đoạn, nên
// `projects/p1` không gồm `projects/p10`; tiền tố rỗng là cả cửa sổ.
import { hashKey } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useSyncExternalStore } from 'react';

export interface DraftStore {
  get(key: string): unknown;
  set(key: string, draft: unknown): void;
  /** Bỏ mọi bản nháp dưới tiền tố (gỡ project). */
  clear(prefix: string): void;
  /** Số bản nháp dưới tiền tố. */
  count(prefix: string): number;
  /** Khoá các bản nháp dưới tiền tố, theo thứ tự tạo. */
  keys(prefix: string): string[];
  /** Số bản nháp theo từng project có bản nháp. */
  byProject(): Record<string, number>;
  subscribe(listener: () => void): () => void;
}

const under = (key: string, prefix: string) => prefix === '' || key === prefix || key.startsWith(`${prefix}/`);

export function createDraftStore(): DraftStore {
  const drafts = new Map<string, unknown>();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());
  const keys = (prefix: string) => [...drafts.keys()].filter((k) => under(k, prefix));
  return {
    get: (key) => drafts.get(key),
    set(key, draft) {
      drafts.set(key, draft);
      notify();
    },
    clear(prefix) {
      const gone = keys(prefix);
      for (const k of gone) drafts.delete(k);
      if (gone.length > 0) notify();
    },
    count: (prefix) => keys(prefix).length,
    keys,
    byProject() {
      const out: Record<string, number> = {};
      for (const key of keys('projects')) {
        const id = key.split('/')[1];
        if (id) out[id] = (out[id] ?? 0) + 1;
      }
      return out;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** Giá trị mặc định chỉ dùng khi render một component ngoài `App` (test). */
export const DraftContext = createContext<DraftStore>(createDraftStore());

export const useDraftStore = (): DraftStore => useContext(DraftContext);

const same = (a: unknown, b: unknown) => hashKey([a]) === hashKey([b]);

export interface Draft<T> {
  /** Bản nháp, chưa có thì giá trị đã lưu. */
  value: T;
  dirty: boolean;
  /** Sửa về đúng giá trị đã lưu thì bản nháp mất, không còn dấu "chưa lưu". */
  set(next: T | ((current: T) => T)): void;
  /** Hoàn tác. */
  reset(): void;
  /**
   * Bỏ bản nháp khi lưu xong. Gọi sau `mutateAsync`, không ở `onSuccess` của `mutate`: rời tab lúc đang lưu thì `onSuccess` đó
   * không chạy và bản nháp cũ ở lại. `sent` là bản nháp lúc bấm Lưu; đã gõ thêm trong lúc chờ thì giữ phần mới.
   */
  saved(sent: T): void;
}

/** Bản nháp của một nhóm. `saved` là giá trị đang lưu; dữ liệu phải ghi được thành JSON. `own`: kho khác kho của cửa sổ. */
export function useDraft<T>(key: string, saved: T, own?: DraftStore): Draft<T> {
  const shared = useDraftStore();
  const store = own ?? shared;
  const stored = useSyncExternalStore(store.subscribe, () => store.get(key)) as T | undefined;
  const dirty = stored !== undefined && !same(stored, saved);
  // Giá trị đã lưu đổi thành đúng bản nháp (cửa sổ khác lưu) → hết bản nháp.
  const stale = stored !== undefined && !dirty;
  useEffect(() => {
    if (stale) store.clear(key);
  }, [store, key, stale]);
  return {
    value: stored ?? saved,
    dirty,
    set(next) {
      const current = (store.get(key) as T | undefined) ?? saved;
      const value = typeof next === 'function' ? (next as (c: T) => T)(current) : next;
      // Không để effect ở trên lo: hàm này còn được gọi khi component đã bị gỡ (engine từ chối lưu sau khi rời tab).
      if (same(value, saved)) store.clear(key);
      else store.set(key, value);
    },
    reset: () => store.clear(key),
    saved(sent) {
      if (store.get(key) === sent) store.clear(key);
    },
  };
}

/** Số bản nháp dưới tiền tố, cho dấu "chưa lưu" của tab hoặc danh mục. */
export function useDraftsIn(prefix: string): number {
  const store = useDraftStore();
  return useSyncExternalStore(
    store.subscribe,
    useCallback(() => store.count(prefix), [store, prefix]),
  );
}

/** Nháp dạng "chỉ các ô đã sửa": gõ lại đúng giá trị đang lưu thì bỏ ô đó khỏi nháp. */
export function editField<D extends object, K extends keyof D>(draft: D, key: K, value: D[K], saved: D[K]): D {
  const { [key]: _old, ...rest } = draft;
  return (value === saved ? rest : { ...rest, [key]: value }) as D;
}
