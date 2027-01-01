// Bản xem trước bài học (F15 R39). Dựng lại sau mỗi thay đổi. Có bài học bị bỏ dấu thì dựng thêm một bản không có nó: trang mục lục và mã băm phải
// đúng với những gì sẽ vào PR.
import type { MemoryLesson } from '@aidev/contracts';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { startTaken, withLeftOut, type LessonsPreview } from './lesson-pick.ts';
import { useDebounced } from '../useDebounced.ts';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { whileOpen } from '../../engine/while-open.ts';

/** Chờ ngừng gõ ở các ô sửa rồi mới dựng lại. */
const PREVIEW_DEBOUNCE_MS = 400;

/** `lessons` rỗng = không có gì để dựng. `stamp` đổi thì dựng lại dù danh sách y nguyên. */
function useBuilt(projectId: string, sprintId: string | undefined, lessons: readonly MemoryLesson[], stamp: string) {
  const engine = useEngine();
  return useQuery({
    queryKey: ['memory.lessons.preview', projectId, sprintId, lessons, stamp],
    enabled: lessons.length > 0,
    queryFn: () => engine.call('memory.lessons.preview', { projectId, ...(sprintId === undefined ? {} : { sprintId }), lessons: [...lessons] }),
    placeholderData: keepPreviousData,
    gcTime: 0,
  });
}

/** `version`: số bản của các ghi nhớ đang dùng. `sprintId`: ghi nhớ của sprint đó trên trạm; vắng = ghi nhớ của máy này. */
export function usePreview(projectId: string, sprintId: string | undefined, lessons: readonly MemoryLesson[], version: string) {
  const [ticks, setTicks] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [round, setRound] = useState(0);
  const body = JSON.stringify(lessons);
  const settled = useDebounced(body, PREVIEW_DEBOUNCE_MS);
  const stamp = `${round}/${version}`;
  const sending = JSON.parse(settled) as MemoryLesson[];
  const all = useBuilt(projectId, sprintId, sending, stamp);
  const safe = all.data ? startTaken(all.data) : new Set<string>();
  const built = new Set(all.data?.files.flatMap((f) => f.noteIds.slice(0, 1)));
  const taken = new Set([...built].filter((id) => ticks.get(id) ?? safe.has(id)));
  const going = taken.size === 0 ? [] : sending.filter((l) => taken.has(l.noteId) || !built.has(l.noteId));
  const final = useBuilt(projectId, sprintId, going, stamp);
  const fresh = body === settled && !all.isFetching && !final.isFetching && !all.isPlaceholderData && !final.isPlaceholderData && !all.isError && !final.isError;
  const sent: LessonsPreview | undefined = taken.size === 0 ? undefined : final.data;
  return {
    preview: all.data && withLeftOut(all.data, sent, taken),
    taken,
    take: (noteId: string, on: boolean) => setTicks(new Map(ticks).set(noteId, on)),
    error: all.error ?? final.error,
    busy: !fresh && !all.isError && !final.isError,
    /** Đúng bản đang hiện; null = chưa tạo PR được. */
    batch: fresh && sent?.batchId && sent.contentHash ? { batchId: sent.batchId, contentHash: sent.contentHash } : null,
    again: () => setRound((n) => n + 1),
  };
}
export type Batch = NonNullable<ReturnType<typeof usePreview>['batch']>;

/** Mục đang dùng trong kho của nhóm, để cập nhật, thay thế hay đánh dấu bỏ. Trang mục lục do app tự sửa nên không có ở đây. */
export function useEntries(projectId: string) {
  const engine = useEngine();
  const q = useQuery({ queryKey: ['memory.entries', projectId], ...whileOpen(() => engine.call('memory.list', { projectId, filter: { scope: 'team', status: 'active' }, limit: 500 })) });
  return (q.data?.items ?? []).filter((e) => e.kind !== 'moc').map(({ id, title }) => ({ id, title }));
}
