// Lưu một workflow soạn từ danh sách của kit thì mục đó thành "đã lưu" (F05 R14, AC-05-32; T-05-56).
import type { QueryClient } from '@tanstack/react-query';
import type { EngineTransport } from '../../../engine/transport.ts';

/** Bản nháp này do AI soạn ở chat nào, cho mục `id` nào của danh sách (`kitItemAsked`), hoặc `id` AI ghi trong bản nháp. */
export interface FromChat {
  sessionId: string;
  id: string;
}

export const kitStatesKey = (sessionId: string) => ['workflow.kitStates', { sessionId }] as const;

/** Workflow đã lưu xong rồi, nên không nhớ được trạng thái thì chỉ là mục còn hiện "Đang soạn", không phải lỗi lưu. */
export async function markKitSaved(engine: EngineTransport, qc: QueryClient, { sessionId, id }: FromChat, savedAs: string): Promise<void> {
  try {
    const { kits } = await engine.call('workflow.kitStates', { sessionId });
    const kit = kits.findLast((k) => k.items.some((i) => i.id === id && i.state !== 'saved'));
    if (!kit) return;
    await engine.call('workflow.kitMark', { ...kit.ref, item: { id, state: 'saved', savedAs } });
    await qc.invalidateQueries({ queryKey: kitStatesKey(sessionId) });
  } catch {
    return;
  }
}
