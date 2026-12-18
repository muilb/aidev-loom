// Bỏ qua / mở lại finding (F09 R12): `finding.dismiss` / `finding.reopen`. Xong (hoặc `conflict`: finding đã đổi trạng
// thái ở nơi khác, ví dụ đã được mở lại / bỏ qua ở cửa sổ khác) → tải lại danh sách `session.findings`.
import type { ApiError } from '@aidev/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { toApiError } from '../../engine/transport.ts';

export type FindingActionInput = { action: 'dismiss'; findingId: string; reason: string } | { action: 'reopen'; findingId: string };

export type FindingActionState =
  | { status: 'idle' | 'done' | 'conflict' }
  | { status: 'sending'; findingId: string }
  | { status: 'failed'; error: ApiError };

export function useFindingAction(onDone?: (v: FindingActionInput) => void) {
  const engine = useEngine();
  const qc = useQueryClient();
  const reload = () => void qc.invalidateQueries({ queryKey: ['session.findings'] });
  const m = useMutation({
    mutationFn: (v: FindingActionInput) =>
      v.action === 'dismiss'
        ? engine.call('finding.dismiss', { findingId: v.findingId, reason: v.reason.trim() })
        : engine.call('finding.reopen', { findingId: v.findingId }),
    onSuccess: (_out, v) => {
      reload();
      onDone?.(v);
    },
    onError: (err) => {
      if (toApiError(err).code === 'conflict') reload();
    },
  });
  let state: FindingActionState = { status: 'idle' };
  if (m.isPending) state = { status: 'sending', findingId: m.variables.findingId };
  else if (m.isSuccess) state = { status: 'done' };
  else if (m.isError) {
    const error = toApiError(m.error);
    state = error.code === 'conflict' ? { status: 'conflict' } : { status: 'failed', error };
  }
  return { state, run: (v: FindingActionInput) => m.mutate(v) };
}
