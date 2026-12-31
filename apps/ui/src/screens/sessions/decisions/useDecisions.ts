// Đọc bản ghi `decisions` qua `decisions.list` (F14 §6): của một step run `decide`, hoặc đúng bản ghi một event nhắc tới.
// `decisions.get` (bản ghi kèm state đã gửi) chỉ dùng khi người dùng bấm "Xem state đã gửi".
import { MAX_PAGE_LIMIT, type DecisionListItem, type Id } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { reread } from '../../../engine/reread.ts';
import { DECISION_EVENTS, type DecisionRef } from './model.ts';

/** Đủ cho mọi bản ghi của step run mới nhất (hỏi Jev, rồi người trả lời): danh sách mới nhất trước. */
const STEP_LIMIT = 50;

/** Bản ghi của `stepRunId`, mới nhất trước; làm mới khi có quyết định mới trong session (không poll). */
export function useStepDecisions(sessionId: Id, stepId: string, stepRunId: Id) {
  const engine = useEngine();
  const qc = useQueryClient();
  useEffect(
    () =>
      engine.subscribe(`session:${sessionId}`, (msgs) => {
        if (msgs.some((m) => m.type === 'event' && DECISION_EVENTS.has(m.event.type))) void reread(qc, ['decisions.list', { sessionId, stepId }]);
      }),
    [engine, qc, sessionId, stepId],
  );
  return useQuery({
    queryKey: ['decisions.list', { sessionId, stepId }],
    queryFn: async () => (await engine.call('decisions.list', { sessionId, point: `step:${stepId}`, limit: STEP_LIMIT })).items,
    select: (items): readonly DecisionListItem[] => items.filter((d) => d.stepRunId === stepRunId),
    // Event chỉ đến khi thẻ đang mở: mở lại thì đọc lại.
    refetchOnMount: 'always',
  });
}

/**
 * Bản ghi của một event: lật trang `decisions.list` tới khi gặp. Không dùng `decisions.get` vì nó còn đọc file state đã
 * gửi, chỉ nên gọi khi người dùng bấm xem (`useDecisionState`). `null` = không còn. Bản ghi không đổi → đọc một lần.
 */
export function useDecision({ sessionId, decisionId, point }: DecisionRef) {
  const engine = useEngine();
  return useQuery({
    queryKey: ['decisions.list', { sessionId, decisionId }],
    queryFn: async (): Promise<DecisionListItem | null> => {
      let cursor: string | null = null;
      do {
        const page: { items: DecisionListItem[]; nextCursor: string | null } = await engine.call('decisions.list', { sessionId, point, limit: MAX_PAGE_LIMIT, ...(cursor === null ? {} : { cursor }) });
        const found = page.items.find((d) => d.id === decisionId);
        if (found) return found;
        cursor = page.nextCursor;
      } while (cursor !== null);
      return null;
    },
  });
}

/**
 * Bản ghi kèm state đã gửi Jev (`decisions.get`, đọc file state): chỉ gọi khi người dùng bấm xem. Không đổi sau khi ghi →
 * đọc một lần (query mặc định không tự làm mới).
 */
export function useDecisionState(decisionId: Id) {
  const engine = useEngine();
  return useQuery({ queryKey: ['decisions.get', decisionId], queryFn: () => engine.call('decisions.get', { id: decisionId }) });
}
