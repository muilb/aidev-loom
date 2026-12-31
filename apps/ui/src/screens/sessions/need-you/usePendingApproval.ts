// Approval đang chờ của một session (F03 R3): id lấy từ `SessionDetail.pendingApprovalId` rồi đọc `approval.get`. Engine
// chưa điền trường này (vắng) → tìm trong `approvals.pending` (theo trang, cũ nhất trước). Làm mới theo event, không poll:
// session đổi (`updatedAt`, `pendingApprovalId`), topic `approvals`, và khoá `approvals.pending` mà thẻ tự làm mới sau
// khi quyết / gặp `conflict`.
import { APPROVALS_PAGE_MAX, type ApprovalView, type Id, type SessionDetail } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError, type EngineTransport } from '../../../engine/transport.ts';
import { whileOpen } from '../../../engine/while-open.ts';
import { reload } from './reload.ts';

const pendingKey = (sessionId: Id) => ['approvals.pending', 'session', sessionId] as const;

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
export function usePendingApproval(session: Pick<SessionDetail, 'id' | 'updatedAt' | 'pendingApprovalId'>) {
  const engine = useEngine();
  const qc = useQueryClient();
  const { id: sessionId, updatedAt, pendingApprovalId: known } = session;

  useEffect(() => engine.subscribe('approvals', () => reload(qc, pendingKey(sessionId))), [engine, qc, sessionId]);
  const version = `${updatedAt}|${String(known)}`;
  const read = useRef(version);
  useEffect(() => {
    // Lần đầu query tự đọc.
    if (read.current === version) return;
    read.current = version;
    reload(qc, pendingKey(sessionId));
  }, [qc, sessionId, version]);

  return useQuery<ApprovalView | null>({
    queryKey: pendingKey(sessionId),
    ...whileOpen(async () => {
      const shown = qc.getQueryData<ApprovalView | null>(pendingKey(sessionId));
      if (typeof known === 'string' && known !== shown?.approval.id) {
        const view = await getApproval(engine, known);
        if (view) return view;
      }
      const again = shown ? await getApproval(engine, shown.approval.id) : null;
      if (again?.state === 'pending' || known !== undefined) return again;
      const next = await findPending(engine, sessionId);
      return next === null ? again : await getApproval(engine, next);
    }),
    // Không giữ lại sau khi rời màn: mở lại session phải hỏi engine, không hiện nút của approval có thể đã quyết.
    gcTime: 0,
  });
}
