// Ghi nhớ tạm của máy này qua Engine API (F15 §6, R56): đọc theo trạng thái, sửa, bỏ, lấy lại. Không có event riêng cho ghi nhớ: đọc lại khi mở
// tab, khi có session đổi (bước ghi nhớ chạy trong session) và khi phần nối trạm đổi (ghi nhớ vừa lên trạm).
import { MEMORY_NOTE_LIMITS, type MemoryNote } from '@aidev/contracts';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { reread } from '../../../engine/reread.ts';
import { whileOpen, whileOpenPages } from '../../../engine/while-open.ts';

/** Session đang chạy báo đổi liên tục; gộp lại rồi mới đọc. */
export const NOTES_REREAD_MS = 1000;

export function useNotes(projectId: string, state: MemoryNote['state']) {
  const engine = useEngine();
  const qc = useQueryClient();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      timer ??= setTimeout(() => {
        timer = undefined;
        void reread(qc, ['memory.notes', projectId]);
      }, NOTES_REREAD_MS);
    };
    const offs = [engine.subscribe('sessions', soon), engine.subscribe('board', soon)];
    return () => {
      clearTimeout(timer);
      for (const off of offs) off();
    };
  }, [engine, qc, projectId]);
  return useInfiniteQuery({
    queryKey: ['memory.notes', projectId, state],
    initialPageParam: null as string | null,
    ...whileOpenPages((cursor) => engine.call('memory.notes', { projectId, state, limit: MEMORY_NOTE_LIMITS.page, ...(cursor === null ? {} : { cursor }) })),
    getNextPageParam: (last) => last.nextCursor,
    select: (d): readonly MemoryNote[] => d.pages.flatMap((p) => p.items),
  });
}

/** Mục đang dùng trong kho của nhóm, để cập nhật, thay thế hay đánh dấu bỏ. Trang mục lục do app tự sửa nên không có ở đây. */
export function useEntries(projectId: string) {
  const engine = useEngine();
  const q = useQuery({ queryKey: ['memory.entries', projectId], ...whileOpen(() => engine.call('memory.list', { projectId, filter: { scope: 'team', status: 'active' }, limit: 500 })) });
  return (q.data?.items ?? []).filter((e) => e.kind !== 'moc').map(({ id, title }) => ({ id, title }));
}

export function useNoteCommands(projectId: string) {
  const engine = useEngine();
  const qc = useQueryClient();
  const again = () => reread(qc, ['memory.notes', projectId]);
  /** Xong khi danh sách đã có bản mới. Lỗi cũng đọc lại: thường là vì ghi nhớ đã đổi ở cửa sổ khác. */
  const run = async (call: () => Promise<{ note: MemoryNote }>): Promise<MemoryNote> => {
    try {
      return (await call()).note;
    } finally {
      await again();
    }
  };
  return {
    again,
    save: (noteId: string, content: MemoryNote['content'], rev: number, lesson?: MemoryNote['lesson']) =>
      run(() => engine.call('memory.note.save', { projectId, noteId, rev, content, ...(lesson === undefined ? {} : { lesson }) })),
    add: (content: MemoryNote['content'], source: string) => run(() => engine.call('memory.note.save', { projectId, content, ...(source === '' ? {} : { lesson: { source } }) })),
    drop: (noteId: string) => run(() => engine.call('memory.note.drop', { projectId, noteId })),
    toStation: (noteId: string, rev: number) => run(() => engine.call('memory.note.toStation', { projectId, noteId, rev })),
    restore: (noteId: string) => run(() => engine.call('memory.note.restore', { projectId, noteId })),
  };
}
