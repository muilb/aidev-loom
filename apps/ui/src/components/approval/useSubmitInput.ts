// Gửi câu trả lời form `input` (F09 R3, R9): `input.submit` dạng approval. `conflict` (đã trả lời ở cửa sổ khác) là kết
// quả riêng, không phải lỗi chung. Thành công → làm mới danh sách Cần bạn và cây session (cùng cách `useDecide`).
import type { ApiError, InputValues } from '@aidev/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';

export type SubmitState = { status: 'idle' | 'sending' | 'done' | 'conflict' } | { status: 'failed'; error: ApiError };

export function useSubmitInput(approvalId: string, onSubmitted?: (values: InputValues) => void) {
  const engine = useEngine();
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: (values: InputValues) => engine.call('input.submit', { approvalId, values }),
    onSuccess: (_out, values) => {
      void qc.invalidateQueries({ queryKey: ['approvals.pending'] });
      void qc.invalidateQueries({ queryKey: ['session.tree'] });
      onSubmitted?.(values);
    },
    onError: (err) => {
      if (toApiError(err).code === 'conflict') void qc.invalidateQueries({ queryKey: ['approvals.pending'] });
    },
  });
  let state: SubmitState = { status: 'idle' };
  if (m.isPending) state = { status: 'sending' };
  else if (m.isSuccess) state = { status: 'done' };
  else if (m.isError) {
    const error = toApiError(m.error);
    state = error.code === 'conflict' ? { status: 'conflict' } : { status: 'failed', error };
  }
  return { state, submit: (values: InputValues) => m.mutate(values) };
}
