// Session đang `queued` cho tooltip Slot (F16 R7: "tooltip: lý do chờ của từng session"). Nguồn: `session.tree` (đọc
// khi mở tooltip) + topic `sessions` (upsert realtime, không poll). Lý do: `SessionNode.queueReason` (02 §5, §14.1).
import type { QueueReason, SessionNode, SessionsTopicEvent, SessionTree } from '@aidev/contracts';
import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { useEngine } from '../../engine/EngineProvider.tsx';
import { useCoalescedTopic } from './useCoalescedTopic.ts';

export type QueuedSession = Pick<SessionNode, 'id' | 'seq' | 'title' | 'state' | 'queueReason' | 'updatedAt'>;

/** Số dòng tối đa trong tooltip; còn lại gộp "+N". */
export const QUEUED_TOOLTIP_MAX = 10;
/** Số upsert nhớ tối đa (session đổi trạng thái sau lần đọc cây). */
const UPDATES_MAX = 500;

/** Mọi session `queued` trong trang đầu của cây (gốc + con), cũ nhất trước. */
export function queuedFromTree(tree: SessionTree): QueuedSession[] {
  const out: QueuedSession[] = [];
  const roots = [...tree.loose.roots, ...tree.projects.flatMap((p) => p.roots)];
  for (const node of roots) {
    if (node.state === 'queued') out.push(node);
    for (const child of node.children ?? []) if (child.state === 'queued') out.push(child);
  }
  return out;
}

/** Gộp upsert từ topic `sessions` vào danh sách đọc từ cây (bản mới hơn theo `updatedAt` thắng). */
export function mergeQueued(base: readonly QueuedSession[], updates: ReadonlyMap<string, QueuedSession>): QueuedSession[] {
  const byId = new Map(base.map((s) => [s.id, s]));
  for (const [id, node] of updates) {
    const known = byId.get(id);
    if (known && known.updatedAt > node.updatedAt) continue;
    if (node.state === 'queued') byId.set(id, node);
    else byId.delete(id);
  }
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

function rememberUpsert(state: ReadonlyMap<string, QueuedSession>, e: SessionsTopicEvent): ReadonlyMap<string, QueuedSession> {
  const next = new Map(state);
  next.delete(e.node.id);
  next.set(e.node.id, e.node);
  if (next.size > UPDATES_MAX) next.delete(next.keys().next().value as string);
  return next;
}

/** `null` khi chưa có dữ liệu (đang đọc, hoặc chưa cần). Đọc cây khi `enabled` (tooltip mở và có session chờ). */
export function useQueuedSessions(enabled: boolean): QueuedSession[] | null {
  const engine = useEngine();
  const tree = useQuery({
    queryKey: ['shell', 'queuedSessions'],
    queryFn: () => engine.call('session.tree', { filter: 'all' }),
    enabled,
    staleTime: 0,
  });
  const updates = useCoalescedTopic('sessions', new Map<string, QueuedSession>() as ReadonlyMap<string, QueuedSession>, rememberUpsert);
  if (tree.isError) return mergeQueued([], updates);
  return tree.data ? mergeQueued(queuedFromTree(tree.data), updates) : null;
}

/** Lý do chờ thành chữ (NFR-10). */
export function queueReasonText(t: TFunction<'f16'>, reason: QueueReason | null, lng: string): string {
  if (!reason) return t('f16:statusBar.queueReason.unknown');
  switch (reason.kind) {
    case 'slots':
      return t('f16:statusBar.queueReason.slots', { running: reason.running, max: reason.max });
    case 'project_slots':
      return t('f16:statusBar.queueReason.project_slots', { running: reason.running, max: reason.max });
    case 'fanout':
      return t('f16:statusBar.queueReason.fanout', { running: reason.running, max: reason.max });
    case 'provider':
      return t('f16:statusBar.queueReason.provider', { provider: reason.provider, running: reason.running, max: reason.max });
    case 'exclusive_check':
      return reason.sessionSeq === null
        ? t('f16:statusBar.queueReason.exclusive_self_test', { check: reason.check })
        : t('f16:statusBar.queueReason.exclusive_check', { check: reason.check, seq: reason.sessionSeq });
    case 'rate_limited':
      return t('f16:statusBar.queueReason.rate_limited', {
        provider: reason.provider,
        time: new Date(reason.retryAt).toLocaleTimeString(lng, { hour: '2-digit', minute: '2-digit' }),
      });
  }
}
