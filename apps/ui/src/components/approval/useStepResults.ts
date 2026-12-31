// Kết quả check của từng bước cho thẻ duyệt (F09 R16): `session.steps` → `session.checks` theo step run mới nhất của mỗi
// bước. Khoá query có `approvalId` như các khối khác của thẻ (vòng sau hỏi lại).
import { useQueries, useQuery } from '@tanstack/react-query';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { whileOpen } from '../../engine/while-open.ts';
import { finishedCheckSteps, type StepResult } from './model.ts';

/** `results` chỉ có khi mọi bước đã tải xong. */
export function useStepResults(sessionId: string, approvalId: string): { results: StepResult[] | undefined; error: unknown } {
  const engine = useEngine();
  const steps = useQuery({ queryKey: ['session.steps', sessionId, approvalId], ...whileOpen(async () => (await engine.call('session.steps', { sessionId })).items) });
  const finished = finishedCheckSteps(steps.data ?? []);
  const runs = useQueries({
    queries: finished.map(({ stepRunId }) => {
      const input = { sessionId, stepRunId, limit: 1 };
      return { queryKey: ['session.checks', input, approvalId], ...whileOpen(() => engine.call('session.checks', input)) };
    }),
  });
  const error = steps.error ?? runs.find((r) => r.error !== null)?.error ?? null;
  if (steps.data === undefined || runs.some((r) => r.data === undefined)) return { results: undefined, error };
  return { results: finished.map(({ step }, i) => ({ step, run: runs[i]?.data?.items[0] ?? null })), error };
}
