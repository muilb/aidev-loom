// Session con của một session `waiting(children)` (F03 R3). Không có query riêng cho con: tìm session trong
// `session.tree` (theo trang của thư mục project) rồi lấy `children`; sau đó áp event `sessions` của từng con.
import type { Id, SessionDetail, SessionNode } from '@aidev/contracts';
import { ApiFailure, apiError } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { toApiError, type EngineTransport } from '../../../engine/transport.ts';
import { whileOpen } from '../../../engine/while-open.ts';
import { reload } from './reload.ts';

async function findRoot(engine: EngineTransport, sessionId: Id, projectId: Id | null): Promise<SessionNode | null> {
  let cursor: string | undefined;
  do {
    const tree = await engine.call('session.tree', { projectId, ...(cursor === undefined ? {} : { cursor }) });
    const folder = projectId === null ? tree.loose : tree.projects[0];
    const hit = folder?.roots.find((r) => r.id === sessionId);
    if (hit) return hit;
    cursor = folder?.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return null;
}

async function loadChildren(engine: EngineTransport, sessionId: Id, projectId: Id | null): Promise<SessionNode[]> {
  let root: SessionNode | null;
  try {
    root = await findRoot(engine, sessionId, projectId);
  } catch (err) {
    // Project đã gỡ (F12 R4): session của nó nằm ở nhóm không thuộc project.
    if (projectId === null || toApiError(err).code !== 'not_found') throw err;
    root = await findRoot(engine, sessionId, null);
  }
  // Không có trong cây (session đã lưu trữ): không biết danh sách con → báo lỗi, không hiện như "không có con".
  if (root === null) throw new ApiFailure(apiError('not_found', 'session không có trong cây'));
  return root.children ?? [];
}

/** Con theo thứ tự tạo (`seq`); con đã lưu trữ không có, như ở cây session. */
export function useChildren({ id: sessionId, projectId }: Pick<SessionDetail, 'id' | 'projectId'>) {
  const engine = useEngine();
  const qc = useQueryClient();
  useEffect(() => {
    const queryKey = ['session.tree', 'children', sessionId];
    return engine.subscribe('sessions', (events) => {
      const mine = events.filter((e) => e.parentId === sessionId).map((e) => e.node);
      if (mine.length === 0) return;
      // Đang đọc: bản đọc về có thể cũ hơn event → đọc lại.
      if (qc.getQueryState(queryKey)?.fetchStatus === 'fetching' || !qc.getQueryData(queryKey)) {
        reload(qc, queryKey);
        return;
      }
      const changed = new Set(mine.map((n) => n.id));
      const latest = [...new Map(mine.map((n) => [n.id, n])).values()].filter((n) => !n.archived);
      qc.setQueryData<SessionNode[]>(queryKey, (cur) => [...(cur ?? []).filter((n) => !changed.has(n.id)), ...latest].sort((a, b) => a.seq - b.seq));
    });
  }, [engine, qc, sessionId]);
  return useQuery<SessionNode[]>({ queryKey: ['session.tree', 'children', sessionId], ...whileOpen(() => loadChildren(engine, sessionId, projectId)), gcTime: 0 });
}
