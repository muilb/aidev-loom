// `session.reviews` (F07 §5, §6): các lần chạy bước `review` cho tab Kiểm tra, mới nhất trước, theo trang. Lọc và làm mới như `session.checks`.
import type { Id, ReviewRunView } from '@aidev/contracts';
import { keepPreviousData, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { reread } from '../../../engine/reread.ts';
import { whileOpenPages } from '../../../engine/while-open.ts';
import { CHECKS_REFRESH_EVENTS } from './useSessionChecks.ts';

export function useSessionReviews(sessionId: Id, stepRunId?: Id) {
  const engine = useEngine();
  const qc = useQueryClient();

  useEffect(
    () =>
      engine.subscribe(`session:${sessionId}`, (events) => {
        if (!events.some((e) => e.type === 'event' && CHECKS_REFRESH_EVENTS.has(e.event.type))) return;
        void reread(qc, { predicate: (q) => q.queryKey[0] === 'session.reviews' && q.queryKey[2] === 'pages' && (q.queryKey[1] as { sessionId?: unknown }).sessionId === sessionId });
      }),
    [engine, qc, sessionId],
  );

  const input = { sessionId, ...(stepRunId === undefined ? {} : { stepRunId }) };
  return useInfiniteQuery({
    // `pages`: khác khoá của khung báo kẹt, vốn đọc đúng một lần chạy và không chia trang.
    queryKey: ['session.reviews', input, 'pages'],
    initialPageParam: null as string | null,
    ...whileOpenPages((cursor) => engine.call('session.reviews', { ...input, ...(cursor === null ? {} : { cursor }) })),
    getNextPageParam: (last) => last.nextCursor,
    select: (d): readonly ReviewRunView[] => d.pages.flatMap((p) => p.items),
    placeholderData: keepPreviousData,
  });
}
