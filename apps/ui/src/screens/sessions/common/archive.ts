// Lưu trữ một session (F01 R8), dùng chung cho cây session và danh sách chat.
import type { Id } from '@aidev/contracts';
import type { EngineTransport } from '../../../engine/transport.ts';
import { dropChatFiles } from '../chat/useChatDraft.ts';

export async function archiveSession(engine: EngineTransport, sessionId: Id): Promise<void> {
  await engine.call('session.archive', { sessionId, archived: true });
  dropChatFiles(engine, sessionId);
}
