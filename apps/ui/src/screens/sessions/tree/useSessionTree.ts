// Dữ liệu cây (F01 R7, R11): `session.tree({filter, query})` — engine lọc + tìm (AC-01-09), mỗi thư mục ≤ 50 gốc
// (AC-01-05); "Xem thêm" gọi trang tiếp của đúng thư mục rồi ghép vào. Đổi bộ lọc / từ khoá → bỏ trang đã ghép.
import type { ApiError, Id, SessionTree, TreeFilter } from '@aidev/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { folderCursor, mergePage } from './data.ts';

/** Chờ người dùng ngừng gõ trước khi hỏi engine (ms). */
export const SEARCH_DEBOUNCE_MS = 150;

export interface SessionTreeData {
  tree: SessionTree | null;
  error: ApiError | null;
  loadMore(projectId: Id | null): void;
  /** Gọi lại `session.tree` (cùng bộ lọc). */
  reload(): void;
}

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

export function useSessionTree(filter: TreeFilter, rawQuery: string): SessionTreeData {
  const engine = useEngine();
  const query = useDebounced(rawQuery.trim(), SEARCH_DEBOUNCE_MS);
  const [tree, setTree] = useState<SessionTree | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  // Mỗi lần đổi bộ lọc là một "thế hệ": kết quả của thế hệ cũ bị bỏ.
  const gen = useRef(0);
  const busy = useRef(new Set<string>());
  const args = useCallback((extra: object = {}) => ({ filter, ...(query ? { query } : {}), ...extra }), [filter, query]);

  useEffect(() => {
    const my = ++gen.current;
    busy.current.clear();
    engine.call('session.tree', args()).then(
      (t) => {
        if (gen.current !== my) return;
        setTree(t);
        setError(null);
      },
      (err: unknown) => gen.current === my && setError(toApiError(err)),
    );
  }, [engine, args, reloadTick]);

  const loadMore = useCallback(
    (projectId: Id | null) => {
      const cursor = tree ? folderCursor(tree, projectId) : null;
      const k = projectId ?? 'loose';
      if (cursor === null || busy.current.has(k)) return;
      busy.current.add(k);
      const my = gen.current;
      engine.call('session.tree', args({ projectId, cursor })).then(
        (page) => {
          busy.current.delete(k);
          if (gen.current === my) setTree((t) => (t ? mergePage(t, projectId, page) : t));
        },
        (err: unknown) => {
          busy.current.delete(k);
          if (gen.current === my) setError(toApiError(err));
        },
      );
    },
    [engine, args, tree],
  );

  const reload = useCallback(() => setReloadTick((n) => n + 1), []);
  return { tree, error, loadMore, reload };
}
