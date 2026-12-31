// Dữ liệu cây (F01 R7, R11): `session.tree({filter, query})` — engine lọc + tìm (AC-01-09), mỗi thư mục ≤ 50 gốc
// (AC-01-05); "Xem thêm" gọi trang tiếp của đúng thư mục rồi ghép vào. Đổi bộ lọc / từ khoá → bỏ trang đã ghép.
// Realtime qua topic `sessions` (F01 R12, AC-01-11). Không có topic mang danh sách / `health` của project (F01 Q3): lệnh
// `project.*` thành công và lỗi `trust_required` khi tạo session invalidate khoá `session.tree` của TanStack Query →
// cây đọc lại, kể cả khi màn Sessions đang ẩn (B4 của chạy thử Phase 1).
import type { ApiError, Id, SessionTree, SessionsTopicEvent, TreeFilter } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';
import { folderCursor, mergePage } from './data.ts';
import { applyUpsert } from './upsert.ts';

/** Chờ người dùng ngừng gõ trước khi hỏi engine (ms). */
export const SEARCH_DEBOUNCE_MS = 150;
/** Gộp event `sessions` trước khi gọi lại `session.tree` (ms). */
export const REFETCH_DEBOUNCE_MS = 200;

/** Áp lần lượt; `null` = có event không áp tại chỗ được, phải gọi lại `session.tree`. */
const applyAll = (tree: SessionTree, events: readonly SessionsTopicEvent[]): SessionTree | null =>
  events.reduce<SessionTree | null>((t, ev) => t && applyUpsert(t, ev), tree);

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

/**
 * Khoá tín hiệu "đọc lại cây". Cây giữ state riêng (ghép trang, áp event tại chỗ) nên không đọc qua TanStack Query;
 * query nhỏ này chỉ để `invalidateQueries({ queryKey: ['session.tree'] })` (khớp theo tiền tố) có chỗ tới.
 */
export const TREE_RELOAD_KEY = ['session.tree', 'reload'] as const;
let reloadSeq = 0;

/** Gọi `onReload` mỗi lần khoá `session.tree` bị invalidate (không gọi ở lần đọc đầu). */
export function useTreeReloadSignal(onReload: () => void): void {
  const { data } = useQuery({ queryKey: TREE_RELOAD_KEY, queryFn: () => ++reloadSeq, staleTime: Infinity });
  const seen = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (data === undefined || data === seen.current) return;
    const first = seen.current === undefined;
    seen.current = data;
    if (!first) onReload();
  }, [data, onReload]);
}

/**
 * Lần đọc đang dở (T-03-38): `events` tới trong lúc đó được áp lên bản đọc về, vì bản đó có thể cũ hơn; `again` = đọc xong thì đọc
 * thêm một lần. Không bỏ lần đọc dở để đọc lại từ đầu: tin tới dồn dập thì cây đứng mãi ở bản cũ (như `engine/reread.ts`).
 */
interface Reading {
  events: SessionsTopicEvent[];
  again: boolean;
}

interface Listener {
  /** "Tất cả" không từ khoá → áp event tại chỗ; bộ lọc khác thì chỉ engine biết session còn khớp không. */
  inPlace: boolean;
  onlyProject: Id | undefined;
  reload(): void;
  onEvents(events: readonly SessionsTopicEvent[], refetch: () => void): void;
}

/** Realtime (F01 R12, không poll). Event không áp tại chỗ được → gọi lại `session.tree`, gộp nhiều event thành một lần. */
function useSessionsTopic({ inPlace, onlyProject, reload, onEvents }: Listener): void {
  const engine = useEngine();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refetch = () => {
      clearTimeout(timer);
      timer = setTimeout(reload, REFETCH_DEBOUNCE_MS);
    };
    const off = engine.subscribe('sessions', (all) => {
      const events = onlyProject ? all.filter((e) => e.projectId === onlyProject) : all;
      if (events.length === 0) return;
      if (inPlace) onEvents(events, refetch);
      else refetch();
    });
    return () => {
      clearTimeout(timer);
      off();
    };
  }, [engine, inPlace, onlyProject, reload, onEvents]);
}

/** `onlyProject`: chỉ thư mục project đó (cửa sổ project, F16 R24); mục Chats khi đó đếm chat của project. */
export function useSessionTree(filter: TreeFilter, rawQuery: string, onlyProject?: Id): SessionTreeData {
  const engine = useEngine();
  const query = useDebounced(rawQuery.trim(), SEARCH_DEBOUNCE_MS);
  const [tree, setTree] = useState<SessionTree | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  // Mỗi lần đổi bộ lọc là một "thế hệ": kết quả của thế hệ cũ bị bỏ.
  const gen = useRef(0);
  const busy = useRef(new Set<string>());
  const reading = useRef<Reading | null>(null);
  const args = useCallback((extra: object = {}) => ({ filter, ...(query ? { query } : {}), ...(onlyProject ? { projectId: onlyProject } : {}), ...extra }), [filter, query, onlyProject]);

  useEffect(() => {
    const my = ++gen.current;
    busy.current.clear();
    const mine: Reading = { events: [], again: false };
    reading.current = mine;
    const finish = (stale: boolean) => {
      reading.current = null;
      if (stale || mine.again) setReloadTick((n) => n + 1);
    };
    engine.call('session.tree', args()).then(
      (t) => {
        if (gen.current !== my) return;
        const next = applyAll(t, mine.events);
        setTree(next ?? t);
        setError(null);
        finish(next === null);
      },
      (err: unknown) => {
        if (gen.current !== my) return;
        setError(toApiError(err));
        finish(false);
      },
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

  const reload = useCallback(() => {
    if (reading.current) reading.current.again = true;
    else setReloadTick((n) => n + 1);
  }, []);
  useTreeReloadSignal(reload);

  const onEvents = useCallback((events: readonly SessionsTopicEvent[], refetch: () => void) => {
    reading.current?.events.push(...events);
    setTree((t) => {
      if (!t) return t;
      const next = applyAll(t, events);
      if (next === null) refetch();
      return next ?? t;
    });
  }, []);
  useSessionsTopic({ inPlace: filter === 'all' && query === '', onlyProject, reload, onEvents });

  return { tree, error, loadMore, reload };
}
