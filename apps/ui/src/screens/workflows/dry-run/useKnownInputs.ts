// Tham số và nhãn của các bước `decide` (F05 R7; T-05-32), lấy từ `workflow.get`, tức là của bản đã lưu. `workflow.validate` không trả
// hai thứ này cho chữ đang gõ, nên với bản chưa lưu chúng chỉ là gợi ý và engine là nơi quyết định đúng sai.
import { DecideWithSchema, decideLabels, type ApiInput, type WorkflowSummary } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';

export interface KnownInputs {
  params: WorkflowSummary['params'];
  /** Bước `decide` → nhãn. */
  labels: ReadonlyMap<string, readonly string[]>;
}

/** `hash`: mã của bản trên đĩa, để đọc lại khi file đổi; null = chưa có file. */
export function useKnownInputs(of: ApiInput<'workflow.get'>, hash: string | null, params: WorkflowSummary['params'] | undefined): KnownInputs {
  const engine = useEngine();
  const q = useQuery({ queryKey: ['workflow.get', of, hash], queryFn: () => engine.call('workflow.get', of), enabled: hash !== null, staleTime: 0 });
  const workflow = hash === null ? undefined : q.data?.workflow;
  return useMemo(() => {
    const labels = (workflow?.steps ?? []).flatMap((s) => {
      const w = s.uses === 'decide' ? DecideWithSchema.safeParse(s.with) : undefined;
      return w?.success ? [[s.id, decideLabels(w.data.question)] as const] : [];
    });
    return { params: workflow ? (workflow.params ?? {}) : (params ?? {}), labels: new Map(labels) };
  }, [workflow, params]);
}
