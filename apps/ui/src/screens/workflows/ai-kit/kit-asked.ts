// Bản nháp trong chat là của mục nào trong danh sách của kit (F05 R14, AC-05-32; T-05-56): của mục mà người dùng bấm "Soạn", kể cả khi AI đặt `id`
// khác trong bản nháp. Đọc lại từ hội thoại, nên tắt app mở lại vẫn đúng.
import { splitDraftMessage, type TranscriptEntry } from '@aidev/contracts';
import type { EngineTransport } from '../../../engine/transport.ts';
import type { DraftRef } from '../ai-draft/draft-ref.ts';

/** Đầu câu `aiKit.message.draft`, giống nhau ở mọi ngôn ngữ. `id` đứng trước mọi chữ của AI nên chữ đó không giả được. */
const ASKED = /^\(id: ([^)]+)\) /;

/** `fix`: câu mở đầu của tin "Nhờ AI sửa lỗi", vẫn là chuyện của mục trước đó. `null` = bản nháp này không do bấm "Soạn" ở một mục. */
export async function kitItemAsked(engine: EngineTransport, { sessionId, stepRunId, turn }: DraftRef, fix: string): Promise<string | null> {
  const { kits } = await engine.call('workflow.kitStates', { sessionId });
  if (kits.length === 0) return null;
  let reached = false;
  let cursor: string | null = null;
  do {
    const page: { items: TranscriptEntry[]; nextCursor: string | null } = await engine.call('session.transcript', { sessionId, limit: 200, ...(cursor === null ? {} : { cursor }) });
    for (const e of page.items.toReversed()) {
      reached ||= e.stepRunId === stepRunId && e.turn === turn;
      const sent = reached && e.item.type === 'user' ? splitDraftMessage(e.item.text) : null;
      // Tin gửi bằng nút "Gửi" thường chỉ nói tiếp về việc đang làm.
      if (sent === null || (sent.kind === 'workflow-draft' && sent.text.startsWith(fix))) continue;
      return (sent.kind === 'workflow-draft' && ASKED.exec(sent.text)?.[1]) || null;
    }
    cursor = page.nextCursor;
  } while (cursor !== null);
  return null;
}
