// Approval đang chờ của một session (F03 R3). `SessionDetail` không có id approval nên tìm trong `approvals.pending`
// (theo trang, cũ nhất trước) rồi đọc `approval.get`. Làm mới theo event, không poll: session đổi (`updatedAt`), topic
// `approvals`, và khoá `approvals.pending` mà thẻ tự làm mới sau khi quyết / gặp `conflict`.
import { APPROVALS_PAGE_MAX, type ApprovalView, type Id, type SessionDetail } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError, type EngineTransport } from '../../../engine/transport.ts';

async function getApproval(engine: EngineTransport, approvalId: Id): Promise<ApprovalView | null> {
  try {
    return await engine.call('approval.get', { approvalId });
  } catch (err) {
    if (toApiError(err).code === 'not_found') return null;
    throw err;
  }
}

async function findPending(engine: EngineTransport, sessionId: Id): Promise<Id | null> {
  let cursor: string | undefined;
  do {
    const page = await engine.call('approvals.pending', { limit: APPROVALS_PAGE_MAX, ...(cursor === undefined ? {} : { cursor }) });
    const hit = page.items.find((a) => a.sessionId === sessionId);
    if (hit) return hit.id;
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return null;
}

/**
 * `null` = session chưa có approval nào đang chờ. Approval đang hiện mà vừa được quyết / hết hạn ở nơi khác thì vẫn trả nó
 * với trạng thái mới (thẻ chuyển sang chỉ đọc) cho tới khi session rời `waiting` hoặc có approval khác.
 */
export function usePendingApproval(session: Pick<SessionDetail, 'id' | 'updatedAt'>) {
  const engine = useEngine();
  const qc = useQueryClient();
  const { id: sessionId, updatedAt } = session;

  useEffect(() => engine.subscribe('approvals', () => void qc.invalidateQueries({ queryKey: ['approvals.pending', 'session', sessionId] })), [engine, qc, sessionId]);
  const read = useRef(updatedAt);
  useEffect(() => {
    // Lần đầu query tự đọc.
    if (read.current === updatedAt) return;
    read.current = updatedAt;
    void qc.invalidateQueries({ queryKey: ['approvals.pending', 'session', sessionId] });
  }, [qc, sessionId, updatedAt]);

  return useQuery<ApprovalView | null>({
    queryKey: ['approvals.pending', 'session', sessionId],
    queryFn: async () => {
      const shown = qc.getQueryData<ApprovalView | null>(['approvals.pending', 'session', sessionId]);
      const again = shown ? await getApproval(engine, shown.approval.id) : null;
      if (again?.state === 'pending') return again;
      const next = await findPending(engine, sessionId);
      return next === null ? again : await getApproval(engine, next);
    },
    // Không giữ lại sau khi rời màn: mở lại session phải hỏi engine, không hiện nút của approval có thể đã quyết.
    gcTime: 0,
  });
}
