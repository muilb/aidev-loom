// Gửi quyết định approval (F09 R2, R9): `approval.decide`; `conflict` (đã có quyết định ở cửa sổ khác) là kết quả riêng,
// không phải lỗi chung. Thành công → làm mới danh sách Cần bạn và cây session.
import type { ApiError, ApprovalDecision } from '@aidev/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';

export type DecideState = { status: 'idle' | 'sending' | 'done' | 'conflict' } | { status: 'failed'; error: ApiError };

export function useDecide(approvalId: string, onDecided?: (decision: ApprovalDecision) => void) {
  const engine = useEngine();
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: (v: { decision: ApprovalDecision; comment: string }) => {
      const comment = v.comment.trim();
      return engine.call('approval.decide', { approvalId, decision: v.decision, ...(comment === '' ? {} : { comment }) });
    },
    onSuccess: (_out, v) => {
      void qc.invalidateQueries({ queryKey: ['approvals.pending'] });
      void qc.invalidateQueries({ queryKey: ['session.tree'] });
      onDecided?.(v.decision);
    },
    onError: (err) => {
      if (toApiError(err).code === 'conflict') void qc.invalidateQueries({ queryKey: ['approvals.pending'] });
    },
  });
  let state: DecideState = { status: 'idle' };
  if (m.isPending) state = { status: 'sending' };
  else if (m.isSuccess) state = { status: 'done' };
  else if (m.isError) {
    const error = toApiError(m.error);
    state = error.code === 'conflict' ? { status: 'conflict' } : { status: 'failed', error };
  }
  return { state, decide: (decision: ApprovalDecision, comment: string) => m.mutate({ decision, comment }) };
}
