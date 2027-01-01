// `session.iterations` (F03 R12): từng vòng của session, mới nhất trước, theo trang. Dùng để biết có nên hiện công tắc "Theo vòng" và để
// vẽ các khối vòng. Làm mới theo event của topic `session:<id>` như tab Kiểm tra, thêm lúc mở vòng mới; không poll.
import type { Id, SessionIteration } from '@aidev/contracts';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { reread } from '../../../engine/reread.ts';
import { whileOpenPages } from '../../../engine/while-open.ts';
import { CHECKS_REFRESH_EVENTS } from '../checks/useSessionChecks.ts';
import { STEP_REFRESH_EVENTS } from './model.ts';

const key = (sessionId: Id) => ['session.iterations', sessionId] as const;

/** `enabled = false` khi chưa bước nào chạy lại: session đó chỉ có một vòng, không cần hỏi engine. */
export function useSessionIterations(sessionId: Id, enabled: boolean) {
  const engine = useEngine();
  const qc = useQueryClient();

  useEffect(() => {
    if (!enabled) return undefined;
    return engine.subscribe(`session:${sessionId}`, (events) => {
      if (events.some((e) => e.type === 'event' && (STEP_REFRESH_EVENTS.has(e.event.type) || CHECKS_REFRESH_EVENTS.has(e.event.type)))) void reread(qc, key(sessionId));
    });
  }, [engine, qc, sessionId, enabled]);

  return useInfiniteQuery({
    queryKey: key(sessionId),
    enabled,
    initialPageParam: null as string | null,
    ...whileOpenPages((cursor) => engine.call('session.iterations', { sessionId, ...(cursor === null ? {} : { cursor }) })),
    getNextPageParam: (last) => last.nextCursor,
    select: (d): readonly SessionIteration[] => d.pages.flatMap((p) => p.items),
  });
}
