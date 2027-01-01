// Đọc và ghi ghi nhớ của một sprint, thẳng trên trạm (F17 R51, R52). Trạm báo đổi thì `useBoard` đọc lại.
import type { MemoryNoteContent } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { reread } from '../../../engine/reread.ts';
import { toApiError } from '../../../engine/transport.ts';

/** Mất nối thì giữ bản đã đọc; nối lại thì đọc lại vì tin báo có thể đã mất. */
export function useSprintNotes(projectId: string, sprintId: string | undefined, connected: boolean) {
  const engine = useEngine();
  return useQuery({
    queryKey: ['board.notes', { projectId, sprintId: sprintId ?? '' }],
    queryFn: () => engine.call('board.notes', { projectId, sprintId: sprintId ?? '' }),
    enabled: connected && sprintId !== undefined,
  });
}

export function useNoteCommands(projectId: string) {
  const engine = useEngine();
  const qc = useQueryClient();
  const [error, setError] = useState<{ noteId: string; code: string } | null>(null);
  /** Xong hay bị từ chối đều chờ đọc lại, để bản mới của người khác hiện ngay cạnh chữ đang gõ. */
  const settled = async <T>(work: Promise<T>): Promise<T> => {
    try {
      return await work;
    } finally {
      await reread(qc, ['board.notes', { projectId }]);
    }
  };
  return {
    /** Lần "Muốn giữ" vừa hỏng, của đúng ghi nhớ nào. */
    error,
    add: (sprintId: string, content: MemoryNoteContent) => settled(engine.call('board.note.add', { projectId, sprintId, content })),
    save: (noteId: string, content: MemoryNoteContent, expectedRev: number) => settled(engine.call('board.note.save', { projectId, noteId, expectedRev, content })),
    /** Không khoá nút lúc đang gửi: trạm chỉ ghi có hay không, nên bấm hai lần không hại gì. */
    want: (noteId: string, want: boolean): void => {
      setError(null);
      void settled(engine.call('board.note.want', { projectId, noteId, want }))
        .catch((err: unknown) => setError({ noteId, code: toApiError(err).reason ?? toApiError(err).code }));
    },
  };
}
