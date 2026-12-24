// Query của màn Memory (F15 §6; T-15-17): `memory.list` theo trang (cursor, INV-11), `memory.get` khi mở một mục,
// `memory.lint` cho mục sai định dạng (R18: mục sai không có trong `memory.list`). Đọc lại mỗi lần mở màn: kho đọc ở commit
// cấu hình của project, đổi khi fetch hay tin cậy lại ngoài màn này.
import type { ApiInput, MemoryListItem } from '@aidev/contracts';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useEngine } from '../../engine/EngineProvider.tsx';

/** Số mục mỗi trang (engine cho tối đa `MEMORY_PAGE_MAX` = 500). */
export const MEMORY_PAGE = 100;

type Filter = NonNullable<ApiInput<'memory.list'>['filter']>;

/** `filter` null = bộ lọc sai: không gọi engine. */
export function useMemoryList(projectId: string, filter: Filter | null) {
  const engine = useEngine();
  return useInfiniteQuery({
    queryKey: ['memory.list', projectId, filter],
    enabled: filter !== null,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      engine.call('memory.list', { projectId, limit: MEMORY_PAGE, ...(filter && Object.keys(filter).length > 0 ? { filter } : {}), ...(pageParam === null ? {} : { cursor: pageParam }) }),
    getNextPageParam: (last) => last.nextCursor,
    select: (d): readonly MemoryListItem[] => d.pages.flatMap((p) => p.items),
    staleTime: 0,
  });
}

export function useMemoryEntry(projectId: string, id: string) {
  const engine = useEngine();
  return useQuery({ queryKey: ['memory.get', projectId, id], queryFn: () => engine.call('memory.get', { projectId, id }), staleTime: 0 });
}

export function useMemoryLint(projectId: string) {
  const engine = useEngine();
  return useQuery({ queryKey: ['memory.lint', projectId], queryFn: () => engine.call('memory.lint', { projectId }), staleTime: 0 });
}
