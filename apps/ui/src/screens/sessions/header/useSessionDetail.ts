// `session.get` + cập nhật realtime từ topic `session:<id>` (F03 §6). Không poll: event `session` thay dữ liệu cache.
// Client engine đếm tham chiếu subscribe nên nhiều hook cùng nghe một topic vẫn chỉ một đăng ký trên dây (NFR-03).
import type { Id, SessionDetail } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';

export const sessionKey = (sessionId: Id) => ['session.get', sessionId] as const;

export function useSessionDetail(sessionId: Id) {
  const engine = useEngine();
  const qc = useQueryClient();

  useEffect(
    () =>
      engine.subscribe(`session:${sessionId}`, (events) => {
        for (const e of events) if (e.type === 'session' && e.session.id === sessionId) qc.setQueryData(sessionKey(sessionId), e.session);
      }),
    [engine, qc, sessionId],
  );

  return useQuery<SessionDetail>({
    queryKey: sessionKey(sessionId),
    queryFn: () => engine.call('session.get', { sessionId }),
  });
}
