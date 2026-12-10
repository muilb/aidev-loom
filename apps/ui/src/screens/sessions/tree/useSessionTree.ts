// Dữ liệu cây (F01 R7, R11): `session.tree({filter, query})` — engine lọc + tìm (AC-01-09), mỗi thư mục ≤ 50 gốc
// (AC-01-05); "Xem thêm" gọi trang tiếp của đúng thư mục rồi ghép vào. Đổi bộ lọc / từ khoá → bỏ trang đã ghép.
// Realtime qua topic `sessions` (F01 R12, AC-01-11).
import type { ApiError, Id, SessionTree, TreeFilter } from '@aidev/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { folderCursor, mergePage } from './data.ts';
import { applyUpsert } from './upsert.ts';

/** Chờ người dùng ngừng gõ trước khi hỏi engine (ms). */
export const SEARCH_DEBOUNCE_MS = 150;
/** Gộp event `sessions` trước khi gọi lại `session.tree` (ms). */
export const REFETCH_DEBOUNCE_MS = 200;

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

  // Realtime (F01 R12, không poll): "Tất cả" không từ khoá → áp event tại chỗ; bộ lọc khác (engine mới biết session còn
  // khớp không) hoặc event không áp được → gọi lại `session.tree`, gộp nhiều event thành một lần.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refetch = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setReloadTick((n) => n + 1), REFETCH_DEBOUNCE_MS);
    };
    const off = engine.subscribe('sessions', (events) => {
      if (filter !== 'all' || query !== '') return refetch();
      setTree((t) => {
        if (!t) return t;
        let next: SessionTree | null = t;
        for (const ev of events) next = next && applyUpsert(next, ev);
        if (next === null) refetch();
        return next ?? t;
      });
    });
    return () => {
      clearTimeout(timer);
      off();
    };
  }, [engine, filter, query]);

  return { tree, error, loadMore, reload };
}
