// `session.get` + cập nhật realtime từ topic `session:<id>` (F03 §6). Không poll: event `session` thay dữ liệu cache.
// Client engine đếm tham chiếu subscribe nên nhiều hook cùng nghe một topic vẫn chỉ một đăng ký trên dây (NFR-03).
import type { Id, SessionDetail } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { reread } from '../../../engine/reread.ts';

export const sessionKey = (sessionId: Id) => ['session.get', sessionId] as const;

export function useSessionDetail(sessionId: Id) {
  const engine = useEngine();
  const qc = useQueryClient();

  useEffect(
    () =>
      engine.subscribe(`session:${sessionId}`, (events) => {
        const key = sessionKey(sessionId);
        const session = events.findLast((e) => e.type === 'session' && e.session.id === sessionId);
        if (session?.type !== 'session') return;
        // Đang đọc: bản đọc về có thể cũ hơn event và sẽ ghi đè lên nó → đọc thêm một lần sau đó, thay vì áp event.
        if ((qc.getQueryState(key)?.fetchStatus ?? 'idle') === 'idle') qc.setQueryData(key, session.session);
        else void reread(qc, key);
      }),
    [engine, qc, sessionId],
  );

  return useQuery<SessionDetail>({
    queryKey: sessionKey(sessionId),
    queryFn: () => engine.call('session.get', { sessionId }),
    // Event chỉ tới khi màn đang mở; quay lại phiên đã xem thì cache có thể cũ (`staleTime: Infinity`) → đọc lại.
    refetchOnMount: 'always',
  });
}
