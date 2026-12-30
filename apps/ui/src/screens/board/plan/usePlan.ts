// Bản kế hoạch đang soạn của một project (F17 R36, R37; T-17-79): đọc bản đã lưu, đặt phần chưa lưu lên trên, và các hàm sửa.
import type { SprintPlan } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { useDraftStore } from '../../../shell/drafts.ts';
import { isSavable, planDraftKey, planQueryKey, planSaver, type PendingPlan } from './plan-saver.ts';

/** `suggest`: bản để bắt đầu khi chưa soạn lần nào; chưa sửa gì thì không lưu. */
export function usePlan(projectId: string, suggest: () => SprintPlan) {
  const engine = useEngine();
  const qc = useQueryClient();
  const drafts = useDraftStore();
  const [fallback] = useState(suggest);
  const saver = planSaver(engine, qc, drafts, projectId);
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
  return {
    /** Đã đọc được lần nào chưa. */
    ready: q.data !== undefined,
    loadError: q.error,
    plan: pending?.plan ?? saved?.plan ?? fallback,
    /** Lần đưa đi gần nhất, cho T-17-80. */
    send: saved?.send ?? null,
    /** Đã có bản nháp để bỏ. */
    exists: pending !== undefined || saved !== null,
    save: { ...state, waiting: pending !== undefined, invalid: pending !== undefined && !isSavable(pending.plan) },
    edit,
    retry: () => void saver.flush(),
    restoreMine: () => state.replaced && edit(() => state.replaced as SprintPlan),
    acceptOther: saver.acceptOther,
    discard: saver.discard,
  };
}
export type PlanState = ReturnType<typeof usePlan>;
