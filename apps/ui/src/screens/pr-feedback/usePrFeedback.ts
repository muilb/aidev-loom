// Góp ý trên PR của một session (F10 R11, R12; T-10-40): hiện bản đã lưu ngay, mở màn thì đọc lại PR một lần, sau đó theo topic `pr`.
import type { Id, PrFeedbackView } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { reread } from '../../engine/reread.ts';
import { toApiError } from '../../engine/transport.ts';
import { whileOpen } from '../../engine/while-open.ts';

export function usePrFeedback(sessionId: Id) {
  const engine = useEngine();
  const qc = useQueryClient();
  const saved = useQuery({ queryKey: ['pr.feedback', sessionId], ...whileOpen(() => engine.call('pr.feedback', { sessionId })) });
  const view = saved.data ?? null;
  const prUrl = view?.prUrl;
  useEffect(
    () => {
      if (prUrl !== undefined) return engine.subscribe('pr', (events) => void (events.some((e) => e.prUrl === prUrl) && reread(qc, ['pr.feedback', sessionId])));
    },
    [engine, qc, sessionId, prUrl],
  );
  const read = useQuery({
    queryKey: ['pr.feedback.refresh', sessionId],
    enabled: view !== null && view.latestSessionId === sessionId && (view.reading?.state ?? 'open') === 'open',
    gcTime: 0,
    queryFn: async () => {
      const next = await engine.call('pr.feedback.refresh', { sessionId });
      qc.setQueryData<PrFeedbackView | null>(['pr.feedback', sessionId], next);
      return next;
    },
  });
  const failed = saved.error ?? read.error;
  const error = failed === null ? null : toApiError(failed);
  // Engine bản này chưa có phần góp ý: coi như không có gì để hiện.
  return { view, reading: read.isFetching, error: error?.code === 'unsupported' ? null : error, reload: () => void read.refetch() };
}
