// Bản kế hoạch đang soạn của một project (F17 R36, R37; T-17-79, T-17-80): đọc bản đã lưu, đặt phần chưa lưu lên trên, các hàm sửa,
// đưa đi và đưa tiếp.
import type { SprintPlan } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { useDraftStore } from '../../../shell/drafts.ts';
import { isSavable, type PendingPlan } from './plan-drain.ts';
import { planDraftKey, planQueryKey, planSaver } from './plan-saver.ts';
import type { StartWhat } from './plan-starter.ts';

/** `suggest`: bản để bắt đầu khi chưa soạn lần nào; chưa sửa gì thì không lưu. */
export function usePlan(projectId: string, suggest: () => SprintPlan) {
  const engine = useEngine();
  const qc = useQueryClient();
  const drafts = useDraftStore();
  const [fallback, setFallback] = useState(suggest);
  const saver = planSaver(engine, qc, drafts, projectId);
  // Không dùng `whileOpen`: `planSaver` cũng ghi vào khoá này.
  const q = useQuery({ queryKey: planQueryKey(projectId), queryFn: () => engine.call('board.plan.get', { projectId }), refetchOnMount: 'always' });
  const state = useSyncExternalStore(saver.subscribe, saver.state);
  const pending = useSyncExternalStore(drafts.subscribe, () => drafts.get(planDraftKey(projectId))) as PendingPlan | undefined;
  useEffect(() => {
    const flush = () => void saver.flush();
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [saver]);
  const edit = useCallback((change: (plan: SprintPlan) => SprintPlan) => saver.edit(change, fallback), [saver, fallback]);
  const saved = q.data?.current ?? null;
  const plan = pending?.plan ?? saved?.plan ?? fallback;
  return {
    /** Đã đọc được lần nào chưa. */
    ready: q.data !== undefined,
    loadError: q.error,
    plan,
    /** Lần đưa đi gần nhất (R41). */
    send: saved?.send ?? null,
    /** Đang đưa đi: không sửa được kế hoạch (R40). */
    locked: state.starting || saved?.send?.state === 'sending',
    /** Đã có bản nháp để bỏ. */
    exists: pending !== undefined || saved !== null,
    save: { ...state, waiting: pending !== undefined, invalid: pending !== undefined && !isSavable(pending.plan) },
    edit,
    retry: () => void saver.flush(),
    restoreMine: saver.restoreMine,
    acceptOther: saver.acceptOther,
    discard: async () => {
      const error = await saver.discard();
      // Sprint gợi ý lúc mở màn có thể vừa được mở, nên gợi ý lại.
      if (error === null) setFallback(suggest());
      return error;
    },
    /** Đưa đúng bản đang hiện. Trả lỗi để hiện, `null` = engine đã nhận việc. */
    start: (what: StartWhat) => saver.start(plan, what),
  };
}
export type PlanState = ReturnType<typeof usePlan>;
