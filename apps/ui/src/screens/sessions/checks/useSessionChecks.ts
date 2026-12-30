// `session.checks` (F03 R6, F08 §6): các lần chạy check / policy của session, mới nhất trước, theo trang (cursor).
// `stepRunId` = chỉ lần chạy của bước chọn ở dải bước. Làm mới theo event của topic `session:<id>` (không poll).
import type { CheckRunView, DomainEventType, Id } from '@aidev/contracts';
import { keepPreviousData, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { reread } from '../../../engine/reread.ts';

/** Event làm đổi kết quả tab Kiểm tra: lần chạy mới / xong, policy override, bỏ qua / mở lại finding (F09 R12). */
export const CHECKS_REFRESH_EVENTS: ReadonlySet<DomainEventType> = new Set([
  'step_started',
  'step_finished',
  'check_result',
  'policy_result',
  'policy_override',
  'finding_dismissed',
  'finding_reopened',
]);

export const checksKey = (sessionId: Id, stepRunId?: Id) => ['session.checks', { sessionId, ...(stepRunId === undefined ? {} : { stepRunId }) }] as const;

export function useSessionChecks(sessionId: Id, stepRunId?: Id) {
  const engine = useEngine();
  const qc = useQueryClient();

  useEffect(
    () =>
      engine.subscribe(`session:${sessionId}`, (events) => {
        if (!events.some((e) => e.type === 'event' && CHECKS_REFRESH_EVENTS.has(e.event.type))) return;
        void reread(qc, { predicate: (q) => q.queryKey[0] === 'session.checks' && (q.queryKey[1] as { sessionId?: unknown } | undefined)?.sessionId === sessionId });
      }),
    [engine, qc, sessionId],
  );

  return useInfiniteQuery({
    queryKey: checksKey(sessionId, stepRunId),
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) =>
      engine.call('session.checks', { sessionId, ...(stepRunId === undefined ? {} : { stepRunId }), ...(pageParam === null ? {} : { cursor: pageParam }) }),
    getNextPageParam: (last) => last.nextCursor,
    select: (d): readonly CheckRunView[] => d.pages.flatMap((p) => p.items),
    // Đổi bước lọc: giữ dữ liệu cũ làm chỗ giữ (tab không biến mất trong lúc tải); `ChecksTab` hiện "đang tải".
    placeholderData: keepPreviousData,
    // Event chỉ đến khi màn session đang mở; quay lại thì cache có thể cũ (`staleTime: Infinity`).
    refetchOnMount: 'always',
  });
}
