// Lần chạy thử gần nhất của một project (F08 R15; T-08-32). Đọc từ kho mutation nên đổi tab rồi quay lại vẫn còn nút Dừng và kết quả.
import type { ApiOutput, ChecksFileView } from '@aidev/contracts';
import { useMutation, useMutationState, useQueryClient } from '@tanstack/react-query';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError } from '../../../engine/transport.ts';

/** Đúng những gì hộp xác nhận đã hiện: engine từ chối nếu bản nháp hoặc commit cấu hình khác đi. */
export interface TrialInput {
  yaml: string;
  confirmedHash: string;
  configSha: string;
  commands: ApiOutput<'project.checkDraft'>['commands'];
  file: ChecksFileView;
}

export function useTrialRun(projectId: string) {
  const engine = useEngine();
  const qc = useQueryClient();
  const mutationKey = ['project.trial', projectId];
  const { mutate } = useMutation({
    mutationKey,
    mutationFn: ({ yaml, confirmedHash, configSha }: TrialInput) => engine.call('project.selfTestChecks', { projectId, draft: { yaml, confirmedHash, configSha } }),
    onError: (e) => {
      if (toApiError(e).code !== 'conflict') return;
      // Repo đổi giữa chừng: đọc lại commit cấu hình, rồi kiểm lại bản nháp ở commit đó.
      void qc.invalidateQueries({ queryKey: ['project.checks', { projectId }] });
      void qc.invalidateQueries({ queryKey: ['project.checkDraft'] });
    },
  });
  const last = useMutationState({ filters: { mutationKey }, select: (m) => m.state }).at(-1);
  return {
    run: mutate,
    running: last?.status === 'pending',
    input: last?.variables as TrialInput | undefined,
    result: last?.data as ApiOutput<'project.selfTestChecks'> | undefined,
    errorCode: last?.status === 'error' ? toApiError(last.error).code : null,
  };
}
