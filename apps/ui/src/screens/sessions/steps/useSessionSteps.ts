// `session.steps` + làm mới theo event `step_started` / `step_finished` (và `loop_iteration`, `decision_made`) của
// topic `session:<id>` (F03 R2, §6). Không poll; client engine đếm tham chiếu subscribe nên vẫn một đăng ký (NFR-03).
import type { Id, StepView } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { reread } from '../../../engine/reread.ts';
import { STEP_REFRESH_EVENTS } from './model.ts';

export const stepsKey = (sessionId: Id) => ['session.steps', sessionId] as const;

export function useSessionSteps(sessionId: Id) {
  const engine = useEngine();
  const qc = useQueryClient();

  useEffect(
    () =>
      engine.subscribe(`session:${sessionId}`, (events) => {
        if (events.some((e) => e.type === 'event' && STEP_REFRESH_EVENTS.has(e.event.type))) void reread(qc, stepsKey(sessionId));
      }),
    [engine, qc, sessionId],
  );

  return useQuery<readonly StepView[]>({
    queryKey: stepsKey(sessionId),
    queryFn: async () => (await engine.call('session.steps', { sessionId })).items,
    // Event chỉ đến khi dải đang hiển thị; quay lại session đã xem thì cache có thể cũ (`staleTime: Infinity`) → tải lại.
    refetchOnMount: 'always',
  });
}
